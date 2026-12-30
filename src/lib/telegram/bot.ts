import { connectDatabase } from "@/lib/database/connection";
import mongoose from "mongoose";
import {
  canApproveClient,
  isKnownTelegramUser,
  parseCallbackData,
  signCallback,
  telegramApi,
} from "@/lib/telegram/client";
import { formatInTimeZone } from "date-fns-tz";
import { approvalSummary, describeStatus, draftContentHash, FAILED_DRAFT_STATUSES, issueKeyboard, syncTelegramDraft } from "@/lib/telegram/status";
import { isCalendarDate, MAX_POST_LENGTH, platformsLabel, shiftDate } from "@/lib/content/post-state";
import { UserError } from "@/lib/errors";
import { canApplyDecision } from "@/lib/approvals/validation";
import { redact } from "@/lib/live/events";
import type { DraftStatus } from "@/types";
import { Client } from "@/models/Client";
import { ContentDraft } from "@/models/ContentDraft";
import { WorkflowRun } from "@/models/WorkflowRun";
import { TelegramNonce } from "@/models/TelegramNonce";
import { applyApprovalDecision, deleteDraft, StaleTelegramDraftError, validateTelegramNonce } from "@/services/approvals/approval.service";
import { logger } from "@/lib/logging/logger";
import type { ApprovalDecision } from "@/types";

const pendingEdits = new Map<string, string>();

async function rememberEdit(userId: string, draftId: string) {
  pendingEdits.set(userId, draftId);
  try {
    const { getRedis } = await import("@/lib/redis/client");
    await getRedis().set(`telegram:edit:${userId}`, draftId, "EX", 60 * 60);
  } catch (error) {
    logger.error({ err: error }, "Could not store the pending Telegram edit in Redis");
  }
}

async function takeEdit(userId: string): Promise<string | undefined> {
  const local = pendingEdits.get(userId);
  pendingEdits.delete(userId);
  try {
    const { getRedis } = await import("@/lib/redis/client");
    const stored = await getRedis().get(`telegram:edit:${userId}`);
    if (stored) await getRedis().del(`telegram:edit:${userId}`);
    return stored ?? local;
  } catch {
    return local;
  }
}

async function hasEdit(userId: string): Promise<boolean> {
  if (pendingEdits.has(userId)) return true;
  try {
    const { getRedis } = await import("@/lib/redis/client");
    return Boolean(await getRedis().get(`telegram:edit:${userId}`));
  } catch {
    return false;
  }
}

async function isAgency(userId: string) {
  const { isAuthorisedTelegramUser } = await import("@/lib/telegram/client");
  return isAuthorisedTelegramUser(userId);
}

export async function sendDraftForApproval(
  draftId: string,
  chatId: string,
  options?: {
    startPart?: number;
    onPartSent?: (part: number, messageId: number) => Promise<void>;
    beforeSend?: () => Promise<void>;
    allowFailed?: boolean;
    /** Also show posts that were already decided, with the actions still available. */
    allowAny?: boolean;
  },
) {
  await connectDatabase();
  const draft = await ContentDraft.findById(draftId).populate("topicId");
  if (!draft) throw new Error("Draft not found");
  const failed = Boolean(options?.allowFailed && FAILED_DRAFT_STATUSES.includes(draft.status));
  if (draft.status !== "pending_approval" && !failed && !options?.allowAny) {
    throw new Error("Only verified drafts pending approval can be sent to Telegram");
  }
  const topic = draft.topicId as unknown as { title?: string; pillarKey?: string };
  const client = await Client.findById(draft.clientId).lean();
  const contentHash = draftContentHash(draft);
  const rows = await issueKeyboard(draft, chatId);
  const sources = (draft.sourceReferences ?? [])
    .map((item: { title?: string; publisher?: string; url?: string }) => `• ${item.title} (${item.publisher}): ${item.url}`)
    .join("\n");
  const text = [
    `AI Risk Desk review`,
    `Client: ${client?.name ?? "Unknown"}`,
    `Date: ${draft.scheduledDate ?? "n/a"}`,
    `Status: ${describeStatus(draft)}`,
    `Topic: ${draft.title || topic?.title || "Untitled"}`,
    `Category: ${topic?.pillarKey ?? "n/a"}`,
    `Platforms: ${platformsLabel(draft)}`,
    ...((draft.revisionNumber ?? 1) > 1 ? [`Version: ${draft.revisionNumber}`] : []),
    `Quality score: ${draft.qualityScores?.total ?? "n/a"}`,
    ...(typeof draft.qualityScores?.writingScore === "number"
      ? [`Writing score: ${draft.qualityScores.writingScore}/10`]
      : []),
    ...(typeof draft.qualityScores?.depth === "number" ? [`Depth score: ${draft.qualityScores.depth}/100`] : []),
    `Editorial notes: ${draft.editorialNotes || "None"}`,
    ...(draft.error ? [`Note: ${draft.error}`] : []),
    ...(failed || FAILED_DRAFT_STATUSES.includes(draft.status)
      ? ["", `This version cannot be approved (${draft.status.replaceAll("_", " ")}). You can regenerate or reject it.`]
      : []),
    "",
    draft.fullContent,
    "",
    ...(draft.hashtags?.length ? [`Hashtags: ${draft.hashtags.join(" ")}`, ""] : []),
    "Sources:",
    sources || "No sources attached",
  ].join("\n");

  const { splitTelegramMessage } = await import("@/services/automation/newsletter.service");
  const parts = splitTelegramMessage(text);
  let result: { message_id: number } = { message_id: draft.telegramMessageId ?? 0 };
  for (let index = options?.startPart ?? 0; index < parts.length; index += 1) {
    await options?.beforeSend?.();
    const last = index === parts.length - 1;
    result = await telegramApi<{ message_id: number }>("sendMessage", {
      chat_id: chatId,
      text: parts[index],
      ...(last && rows.length ? { reply_markup: { inline_keyboard: rows } } : {}),
    });
    if (last) {
      await ContentDraft.updateOne(
        { _id: draft._id },
        {
          $set: { telegramMessageId: result.message_id },
          $push: { telegramMessages: { $each: [{ chatId, messageId: result.message_id, contentHash }], $slice: -20 } },
        },
      );
      // The reviewer may act before the message details are saved.
      await syncTelegramDraft(String(draft._id));
    }
    await options?.onPartSent?.(index + 1, result.message_id);
  }
  return result;
}

export async function notifyAdministrator(chatId: string, text: string) {
  await telegramApi("sendMessage", { chat_id: chatId, text: text.slice(0, 4000) });
}

async function sendHelp(chatId: string) {
  await notifyAdministrator(
    chatId,
    [
      "AI Risk Desk commands:",
      "/start /today /post /pending /approve /edit /regenerate /reject /delete /calendar /status /cancel /stop /run /help",
      "One post is written per day and shared by LinkedIn and Facebook. One approval covers both.",
      "Use the buttons on each post to approve, reject, edit, regenerate or delete it.",
      "/today shows today's post. /post 2027-01-15 shows the post for that date. /calendar lists recent and upcoming posts.",
      "Use /pending to retrieve all drafts waiting for review, including older ones.",
      "Nothing is published without human approval of that exact text.",
    ].join("\n"),
  );
}

export interface TelegramUpdate {
  message?: {
    chat: { id: number };
    from?: { id: number; first_name?: string; last_name?: string; username?: string };
    text?: string;
  };
  callback_query?: {
    id: string;
    from: { id: number; first_name?: string; last_name?: string; username?: string };
    data?: string;
    message?: { message_id?: number; chat: { id: number } };
  };
}

function errorText(error: unknown, fallback: string): string {
  if (error instanceof UserError) return redact(error.message);
  return fallback;
}

async function safeNotify(chatId: string, text: string) {
  try {
    await notifyAdministrator(chatId, text);
  } catch (error) {
    logger.warn({ err: error }, "Could not send Telegram notification");
  }
}

async function revisionQueuedText(): Promise<string> {
  try {
    const { isAutomationEnabled } = await import("@/services/automation/control");
    if (!(await isAutomationEnabled())) {
      return "Revision queued. Automation is paused, so the new draft will be generated after automation resumes with /run.";
    }
  } catch (error) {
    logger.warn({ err: error }, "Could not read automation state");
  }
  return "Revision queued. The new draft will arrive when it is ready.";
}

const PENDING_PAGE_SIZE = 5;

function pendingCallback(cursor: string): string {
  const payload = `p:${cursor}`;
  return `${payload}:${signCallback(payload)}`;
}

function parsePendingCallback(data: string): string | null {
  const parts = data.split(":");
  if (parts.length !== 3 || parts[0] !== "p") return null;
  const [, cursor, signature] = parts;
  if (!mongoose.isValidObjectId(cursor)) return null;
  return signature === signCallback(`p:${cursor}`) ? cursor : null;
}

async function allowedClientIds(userId: string) {
  return (await isAgency(userId))
    ? undefined
    : (await Client.find({ approvers: userId, active: true }).select("_id").lean()).map((item) => item._id);
}

function pendingFilter(allowedClients: unknown[] | undefined) {
  return {
    ...(allowedClients ? { clientId: { $in: allowedClients } } : {}),
    $or: [
      { status: "pending_approval" },
      // Failed regenerations remain actionable from Telegram.
      { status: { $in: FAILED_DRAFT_STATUSES }, "telegramMessages.0": { $exists: true } },
    ],
  };
}

async function sendPendingDrafts(userId: string, chatId: string, cursor?: string) {
  const allowedClients = await allowedClientIds(userId);
  const filter = pendingFilter(allowedClients);
  const total = await ContentDraft.countDocuments(filter);
  const drafts = await ContentDraft.find({
    ...filter,
    ...(cursor ? { _id: { $lt: new mongoose.Types.ObjectId(cursor) } } : {}),
  })
    .sort({ _id: -1 })
    .limit(PENDING_PAGE_SIZE + 1);
  const page = drafts.slice(0, PENDING_PAGE_SIZE);
  if (page.length === 0) {
    await notifyAdministrator(chatId, "No matching drafts.");
    return;
  }
  await notifyAdministrator(
    chatId,
    `${total} draft${total === 1 ? "" : "s"} waiting for review. Showing ${page.length}.`,
  );
  for (const draft of page) {
    const current = await ContentDraft.findById(draft._id).select("status").lean();
    if (!current) continue;
    const failed = FAILED_DRAFT_STATUSES.includes(current.status);
    if (current.status !== "pending_approval" && !failed) continue;
    try {
      await sendDraftForApproval(String(draft._id), chatId, { allowFailed: failed });
    } catch (error) {
      logger.error({ err: error, draftId: String(draft._id) }, "Could not send pending draft to Telegram");
      await safeNotify(chatId, `Could not send the draft for ${draft.scheduledDate ?? "that date"}. Use /pending to try again.`);
    }
  }
  if (drafts.length > PENDING_PAGE_SIZE) {
    const last = page[page.length - 1];
    await telegramApi("sendMessage", {
      chat_id: chatId,
      text: "There are more drafts waiting for review.",
      reply_markup: {
        inline_keyboard: [[{ text: "SHOW MORE", callback_data: pendingCallback(String(last._id)) }]],
      },
    });
  }
}

async function handleCallback(callback: NonNullable<TelegramUpdate["callback_query"]>) {
  const userId = String(callback.from.id);
  const chatId = callback.message ? String(callback.message.chat.id) : userId;
  let answered = false;
  const answer = async (text?: string) => {
    if (answered) return;
    answered = true;
    try {
      await telegramApi("answerCallbackQuery", {
        callback_query_id: callback.id,
        ...(text ? { text: text.slice(0, 200) } : {}),
      });
    } catch (error) {
      logger.warn({ err: error }, "Could not answer Telegram callback");
    }
  };

  try {
    if (!(await isKnownTelegramUser(userId))) {
      await answer("Unauthorised");
      return;
    }
    const data = callback.data ?? "";
    const cursor = parsePendingCallback(data);
    if (cursor) {
      await answer("Loading pending drafts");
      await sendPendingDrafts(userId, chatId, cursor);
      return;
    }

    if (data.startsWith("status:")) {
      const draftId = data.slice("status:".length);
      const draft = mongoose.isValidObjectId(draftId) ? await ContentDraft.findById(draftId).lean() : null;
      if (!draft || !(await canApproveClient(userId, draft.clientId))) {
        await answer("This draft is unavailable");
        return;
      }
      await answer(`${draft.scheduledDate ?? "This draft"}: ${describeStatus(draft)}. Use /post ${draft.scheduledDate ?? ""} to open it.`);
      return;
    }

    if (data.startsWith("keep:")) {
      await answer("The post was kept");
      await clearButtons(chatId, callback.message?.message_id);
      return;
    }

    const parsed = parseCallbackData(data);
    if (!parsed || !mongoose.isValidObjectId(parsed.draftId)) {
      await answer("Invalid callback");
      return;
    }
    const owned = await ContentDraft.findById(parsed.draftId);
    if (!owned) {
      const deleted = await ContentDraft.findOne({ _id: parsed.draftId, deletedAt: { $ne: null } }).select("clientId").lean();
      if (deleted && (await canApproveClient(userId, deleted.clientId))) {
        await answer("This post was deleted");
        return;
      }
    }
    if (!owned || !(await canApproveClient(userId, owned.clientId))) {
      await answer("This draft belongs to another client");
      return;
    }

    await answer(
      parsed.action === "approve"
        ? "Approving draft"
        : parsed.action === "reject"
          ? "Rejecting draft"
          : parsed.action === "regenerate"
            ? "Requesting a new version"
            : undefined,
    );

    if (parsed.action === "view_sources") {
      const nonce = await TelegramNonce.findOne({ nonce: parsed.nonce, draftId: parsed.draftId });
      if (!nonce || nonce.action !== "view_sources" || nonce.telegramUserId !== userId) {
        throw new UserError("Approval callback is invalid or has expired. Use /pending to retrieve the draft.");
      }
      const sources = (owned.sourceReferences ?? [])
        .map((item: { title?: string; url?: string }) => `${item.title}: ${item.url}`)
        .join("\n");
      const { splitTelegramMessage } = await import("@/services/automation/newsletter.service");
      for (const part of splitTelegramMessage(sources || "No sources stored for this draft.")) {
        await notifyAdministrator(chatId, part);
      }
      return;
    }

    if (parsed.action === "edit_text" || parsed.action === "ask_delete") {
      const nonce = await validateTelegramNonce({
        draftId: parsed.draftId,
        nonce: parsed.nonce,
        action: parsed.action,
        telegramUserId: userId,
      });
      if (nonce.contentHash && nonce.contentHash !== draftContentHash(owned)) throw new StaleTelegramDraftError();
      if (parsed.action === "ask_delete") {
        const rows = await issueKeyboard(owned, userId, [["delete"]], 10 * 60 * 1000);
        rows.push([{ text: "KEEP POST", callback_data: `keep:${parsed.draftId}` }]);
        await telegramApi("sendMessage", {
          chat_id: chatId,
          text: `Delete the post for ${owned.scheduledDate ?? "this date"}${owned.title ? ` ("${owned.title}")` : ""}? Scheduled publications will be cancelled and the date will be free again.`,
          reply_markup: { inline_keyboard: rows },
        });
        return;
      }
      if (!["pending_approval", "approved", ...FAILED_DRAFT_STATUSES].includes(owned.status)) {
        throw new UserError("This post can no longer be edited");
      }
      await rememberEdit(userId, `${parsed.draftId}|${draftContentHash(owned)}|text`);
      await notifyAdministrator(
        chatId,
        `Send the complete new text as your next message (up to ${MAX_POST_LENGTH} characters). It replaces the current text${owned.status === "approved" ? " and needs approval again" : ""}. Send /cancel to stop. The current text follows so you can copy it.`,
      );
      await notifyAdministrator(chatId, owned.fullContent);
      return;
    }

    if (parsed.action === "delete") {
      await deleteDraft({ draftId: parsed.draftId, clientId: String(owned.clientId), telegramUserId: userId, nonce: parsed.nonce });
      await clearButtons(chatId, callback.message?.message_id);
      await safeNotify(chatId, `The post for ${owned.scheduledDate ?? "this date"} was deleted.`);
      return;
    }

    if (parsed.action === "edit") {
      const nonce = await validateTelegramNonce({
        draftId: parsed.draftId,
        nonce: parsed.nonce,
        action: "edit",
        telegramUserId: userId,
      });
      if (!canApplyDecision(owned.status as DraftStatus, "edit")) {
        throw new UserError(`This draft is "${owned.status.replaceAll("_", " ")}", so it cannot be changed with "edit"`);
      }
      if (nonce.contentHash && nonce.contentHash !== draftContentHash(owned)) {
        throw new StaleTelegramDraftError();
      }
      await rememberEdit(userId, `${parsed.draftId}|${nonce.contentHash ?? draftContentHash(owned)}`);
      await notifyAdministrator(chatId, "Send the revision instructions for this draft as your next message.");
      return;
    }

    if (!["approve", "reject", "regenerate"].includes(parsed.action)) {
      throw new UserError("Invalid callback");
    }

    try {
      const decided = await applyApprovalDecision({
        draftId: parsed.draftId,
        clientId: String(owned.clientId),
        decision: parsed.action as ApprovalDecision,
        telegramUserId: userId,
        telegramChatId: chatId,
        nonce: parsed.nonce,
      });
      const name = platformsLabel(decided);
      let confirmation: string;
      if (parsed.action === "regenerate") {
        confirmation = await revisionQueuedText();
      } else if (parsed.action === "reject") {
        confirmation = `${name} draft rejected. It will not be published. Use REGENERATE on the post if you want a new version.`;
      } else {
        try {
          confirmation = await approvalSummary(parsed.draftId);
        } catch (error) {
          logger.warn({ err: error }, "Could not read approval publishing status");
          confirmation = `${name} draft approved.`;
        }
      }
      await safeNotify(chatId, confirmation);
    } catch (error) {
      if (error instanceof StaleTelegramDraftError) {
        await sendCurrentVersion(parsed.draftId, chatId);
        return;
      }
      throw error;
    }
  } catch (error) {
    if (error instanceof UserError) {
      logger.info({ reason: error.message }, "Telegram action was not applied");
    } else {
      logger.error({ err: error }, "Telegram action failed");
    }
    if (error instanceof StaleTelegramDraftError) {
      const parsed = parseCallbackData(callback.data ?? "");
      if (parsed) {
        try {
          await sendCurrentVersion(parsed.draftId, chatId);
          return;
        } catch (sendError) {
          logger.error({ err: sendError }, "Could not send current Telegram draft");
        }
      }
    }
    const text = errorText(error, "The Telegram action could not be completed. Use /pending to check the draft and try again.");
    if (!answered) {
      await answer(text);
    } else {
      await safeNotify(chatId, text);
    }
    try {
      const parsed = parseCallbackData(callback.data ?? "");
      if (parsed && mongoose.isValidObjectId(parsed.draftId)) {
        const draft = await ContentDraft.findById(parsed.draftId).select("clientId").lean();
        if (draft && (await canApproveClient(userId, draft.clientId))) {
          await syncTelegramDraft(parsed.draftId);
        }
      }
    } catch (syncError) {
      logger.warn({ err: syncError }, "Could not synchronize Telegram draft status");
    }
  }
}

async function clearButtons(chatId: string, messageId?: number) {
  if (!messageId) return;
  await telegramApi("editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }).catch(
    (error) => logger.warn({ err: error }, "Could not clear Telegram buttons"),
  );
}

async function visibleClients(userId: string) {
  return Client.find((await isAgency(userId)) ? {} : { approvers: userId }).select("name timezone").lean();
}

/** Shows the saved post for a date, or for today in each client's timezone. */
async function sendPostsOn(userId: string, chatId: string, date?: string) {
  const clients = await visibleClients(userId);
  const keys = clients.map((client) => ({
    clientId: client._id,
    scheduledDate: date ?? formatInTimeZone(new Date(), client.timezone || "Europe/London", "yyyy-MM-dd"),
  }));
  const drafts = keys.length ? await ContentDraft.find({ $or: keys }).limit(10).select("_id").lean() : [];
  if (!drafts.length) {
    await notifyAdministrator(chatId, date ? `No post is saved for ${date}.` : "No post is saved for today.");
    return;
  }
  for (const draft of drafts) await sendDraftForApproval(String(draft._id), chatId, { allowAny: true });
}

async function sendCalendar(userId: string, chatId: string) {
  const clients = await visibleClients(userId);
  const names = new Map(clients.map((client) => [String(client._id), client.name]));
  const today = formatInTimeZone(new Date(), clients[0]?.timezone || "Europe/London", "yyyy-MM-dd");
  const scope = { clientId: { $in: clients.map((client) => client._id) } };
  const fields = "clientId title fullContent status scheduledDate approvalStatus approvalSource publishingStatus";
  const [past, upcoming] = await Promise.all([
    ContentDraft.find({ ...scope, scheduledDate: { $lt: today, $gte: shiftDate(today, -30) } }).sort({ scheduledDate: -1 }).limit(5).select(fields).lean(),
    ContentDraft.find({ ...scope, scheduledDate: { $gte: today } }).sort({ scheduledDate: 1 }).limit(15).select(fields).lean(),
  ]);
  const lines = [...past.reverse(), ...upcoming].map((draft) => {
    const title = (draft.title || draft.fullContent.split("\n")[0]).slice(0, 90);
    const owner = clients.length > 1 ? ` [${names.get(String(draft.clientId))}]` : "";
    return `${draft.scheduledDate} · ${describeStatus(draft)}${owner}\n${title}`;
  });
  await notifyAdministrator(
    chatId,
    lines.length ? `${lines.join("\n\n")}\n\nOpen a post with /post YYYY-MM-DD` : "No posts on the calendar yet.",
  );
}

async function sendCurrentVersion(draftId: string, chatId: string) {
  await syncTelegramDraft(draftId);
  const draft = await ContentDraft.findById(draftId).lean();
  if (!draft) throw new UserError("Draft not found", 404);
  const failed = FAILED_DRAFT_STATUSES.includes(draft.status);
  if (draft.status !== "pending_approval" && !failed) {
    await safeNotify(chatId, `This draft is ${draft.status.replaceAll("_", " ")}. Use /post ${draft.scheduledDate ?? ""} to see the current version.`);
    return;
  }
  await safeNotify(chatId, "This draft changed after it was sent. Review the current version below.");
  await sendDraftForApproval(draftId, chatId, { allowFailed: failed });
}

export async function handleTelegramUpdate(update: TelegramUpdate) {
  await connectDatabase();

  const seen =
    update.callback_query?.from ??
    update.message?.from;
  if (seen?.id) {
    const { rememberSeenTelegramUser } = await import("@/lib/telegram/discover");
    void rememberSeenTelegramUser(seen);
  }

  if (update.callback_query) {
    await handleCallback(update.callback_query);
    return;
  }

  const message = update.message;
  if (!message?.text || !message.from) return;
  const userId = String(message.from.id);
  const chatId = String(message.chat.id);
  if (!(await isKnownTelegramUser(userId))) {
    await notifyAdministrator(chatId, "This bot is private.");
    return;
  }

  if ((await hasEdit(userId)) && !message.text.startsWith("/")) {
    const stored = await takeEdit(userId);
    if (!stored) return;
    const [draftId, expectedContentHash, mode] = stored.split("|");
    const draft = await ContentDraft.findById(draftId);
    if (!draft || !(await canApproveClient(userId, draft.clientId))) {
      await notifyAdministrator(chatId, "This draft belongs to another client.");
      return;
    }
    if (mode === "text") {
      if (expectedContentHash && expectedContentHash !== draftContentHash(draft)) {
        await sendCurrentVersion(draftId, chatId);
        return;
      }
      try {
        const { editDraftText } = await import("@/services/content/content.service");
        await editDraftText({ clientId: String(draft.clientId), draftId, fullContent: message.text.trim(), telegramUserId: userId });
      } catch (error) {
        if (error instanceof UserError && (error.status === 400 || /exactly this text/.test(error.message))) {
          await rememberEdit(userId, stored);
          await safeNotify(chatId, `${errorText(error, "The edit was refused")}. Send the corrected text, or /cancel.`.replace("..", "."));
          return;
        }
        logger.error({ err: error }, "Telegram text edit failed");
        await safeNotify(chatId, errorText(error, "The edit could not be saved. Try again."));
        return;
      }
      await safeNotify(chatId, "Your edit was saved. Review it below.");
      await sendDraftForApproval(draftId, chatId, { allowAny: true });
      return;
    }
    try {
      await applyApprovalDecision({
        draftId,
        clientId: String(draft.clientId),
        decision: "edit",
        telegramUserId: userId,
        telegramChatId: chatId,
        notes: message.text,
        expectedContentHash,
      });
    } catch (error) {
      if (error instanceof StaleTelegramDraftError) {
        await sendCurrentVersion(draftId, chatId);
        return;
      }
      logger.error({ err: error }, "Telegram edit failed");
      await safeNotify(chatId, errorText(error, "The edit could not be requested. Use /pending to try again."));
      return;
    }
    await safeNotify(chatId, await revisionQueuedText());
    return;
  }

  const [rawCommand, ...args] = message.text.trim().split(/\s+/);
  const command = rawCommand.replace(/@\w+$/, "");
  try {
    if (command === "/start" || command === "/help") {
      await sendHelp(chatId);
    } else if (command === "/pending") {
      const page = args[0] ? Number(args[0]) : 1;
      if (!Number.isInteger(page) || page < 1) {
        await notifyAdministrator(chatId, "Use /pending or /pending 2 to choose a page.");
        return;
      }
      if (page === 1) {
        await sendPendingDrafts(userId, chatId);
      } else {
        const allowedClients = await allowedClientIds(userId);
        const previous = await ContentDraft.find(pendingFilter(allowedClients))
          .sort({ _id: -1 })
          .skip(page * PENDING_PAGE_SIZE - PENDING_PAGE_SIZE - 1)
          .limit(1)
          .select("_id")
          .lean();
        if (!previous[0]) {
          await notifyAdministrator(chatId, "No matching drafts on this page.");
        } else {
          await sendPendingDrafts(userId, chatId, String(previous[0]._id));
        }
      }
    } else if (command === "/today") {
      await sendPostsOn(userId, chatId);
    } else if (command === "/post") {
      if (!isCalendarDate(args[0])) await notifyAdministrator(chatId, "Use /post YYYY-MM-DD to open the post for that date.");
      else await sendPostsOn(userId, chatId, args[0]);
    } else if (command === "/cancel") {
      await notifyAdministrator(chatId, (await takeEdit(userId)) ? "Edit cancelled." : "There is no edit to cancel.");
    } else if (command === "/stop" || command === "/run") {
      if (!(await isAgency(userId))) {
        await notifyAdministrator(chatId, "Only an administrator can stop or run automation.");
        return;
      }
      const { setAutomationEnabled } = await import("@/services/automation/control");
      await setAutomationEnabled(command === "/run", "telegram", userId);
      await notifyAdministrator(chatId, command === "/run" ? "Automation is running." : "Automation is stopped.");
    } else if (command === "/status") {
      const latest = await WorkflowRun.findOne(
        (await isAgency(userId)) ? {} : { clientId: { $in: (await Client.find({ approvers: userId }).select("_id")).map((item) => item._id) } },
      ).sort({ createdAt: -1 });
      await notifyAdministrator(
        chatId,
        latest
          ? `Latest workflow ${latest.executionId}: ${latest.status} (${latest.currentStage ?? "n/a"})`
          : "No workflow runs yet.",
      );
    } else if (command === "/calendar") {
      await sendCalendar(userId, chatId);
    } else if (["/approve", "/reject", "/regenerate", "/edit", "/delete"].includes(command)) {
      await notifyAdministrator(chatId, "Open /today, /pending or /post YYYY-MM-DD and use the buttons on the post.");
    } else {
      await sendHelp(chatId);
    }
  } catch (error) {
    logger.error({ err: error }, "Telegram command failed");
    await notifyAdministrator(chatId, error instanceof Error ? error.message : "Command failed");
  }
}

export async function pollTelegramUpdates(offset = 0): Promise<number> {
  let updates: Array<TelegramUpdate & { update_id: number }>;
  try {
    updates = await telegramApi<Array<TelegramUpdate & { update_id: number }>>("getUpdates", {
      offset,
      timeout: 20,
      allowed_updates: ["message", "edited_message", "callback_query", "my_chat_member"],
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/conflict/i.test(message)) {
      if (/webhook/i.test(message)) {
        throw new Error(
          "Telegram polling cannot receive approval actions because this bot has an active webhook. Remove the webhook with deleteWebhook to use polling, or set TELEGRAM_POLLING=false and use the webhook.",
        );
      }
      throw new Error(
        "Telegram polling conflict: another worker or process is reading updates for this bot. Run only one polling worker for the same Telegram bot.",
      );
    }
    throw error;
  }
  let next = offset;
  for (const update of updates) {
    try {
      await handleTelegramUpdate(update);
    } catch (error) {
      logger.error({ err: error, updateId: update.update_id }, "Telegram update failed");
      const chat = update.callback_query?.message?.chat.id ?? update.message?.chat.id;
      const from = update.callback_query?.from?.id ?? update.message?.from?.id;
      if (chat && from) {
        try {
          if (await isKnownTelegramUser(String(from))) {
            await safeNotify(String(chat), "The Telegram action could not be completed. Use /pending to check the draft and try again.");
          }
        } catch {
          // Continue with later updates even if the database is unavailable.
        }
      }
    }
    next = update.update_id + 1;
  }
  return next;
}
