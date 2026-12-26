import { connectDatabase } from "@/lib/database/connection";
import { canApproveClient, createCallbackData, isKnownTelegramUser, newNonce, telegramApi } from "@/lib/telegram/client";
import { Client } from "@/models/Client";
import { ContentDraft } from "@/models/ContentDraft";
import { Topic } from "@/models/Topic";
import { WorkflowRun } from "@/models/WorkflowRun";
import { TelegramNonce } from "@/models/TelegramNonce";
import { applyApprovalDecision } from "@/services/approvals/approval.service";
import { logger } from "@/lib/logging/logger";
import { getEnv } from "@/config/env";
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

function isAgency(userId: string) {
  return getEnv().telegramAuthorizedUserIds.includes(userId);
}

function keyboard(draftId: string, userId: string, nonces: Record<string, string>) {
  return {
    inline_keyboard: [
      [
        { text: "APPROVE", callback_data: createCallbackData("approve", draftId, nonces.approve) },
        { text: "EDIT", callback_data: createCallbackData("edit", draftId, nonces.edit) },
      ],
      [
        { text: "REGENERATE", callback_data: createCallbackData("regenerate", draftId, nonces.regenerate) },
        { text: "REJECT", callback_data: createCallbackData("reject", draftId, nonces.reject) },
      ],
      [{ text: "VIEW SOURCES", callback_data: createCallbackData("view_sources", draftId, nonces.view_sources) }],
    ],
  };
}

async function issueNonces(draftId: string, userId: string) {
  const actions = ["approve", "edit", "regenerate", "reject", "view_sources"] as const;
  const nonces: Record<string, string> = {};
  for (const action of actions) {
    const nonce = newNonce();
    nonces[action] = nonce;
    await TelegramNonce.create({
      nonce,
      draftId,
      action,
      telegramUserId: userId,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });
  }
  return nonces;
}

export async function sendDraftForApproval(draftId: string, chatId: string) {
  await connectDatabase();
  const draft = await ContentDraft.findById(draftId).populate("topicId");
  if (!draft) throw new Error("Draft not found");
  if (draft.status !== "pending_approval") {
    throw new Error("Only verified drafts pending approval can be sent to Telegram");
  }
  const topic = draft.topicId as unknown as { title?: string; pillarKey?: string };
  const client = await Client.findById(draft.clientId).lean();
  const nonces = await issueNonces(String(draft._id), chatId);
  const sources = (draft.sourceReferences ?? [])
    .map((item: { title?: string; publisher?: string; url?: string }) => `• ${item.title} (${item.publisher}): ${item.url}`)
    .join("\n");
  const text = [
    `CyberShield review`,
    `Client: ${client?.name ?? "Unknown"}`,
    `Topic: ${topic?.title ?? "Untitled"}`,
    `Pillar: ${topic?.pillarKey ?? "n/a"}`,
    `Platform: ${draft.platform}`,
    `Quality score: ${draft.qualityScores?.total ?? "n/a"}`,
    `Research date: ${draft.researchDate?.toISOString() ?? ""}`,
    `Editorial notes: ${draft.editorialNotes || "None"}`,
    "",
    draft.fullContent,
    "",
    `Hashtags: ${(draft.hashtags ?? []).join(" ")}`,
    "",
    "Sources:",
    sources || "No sources attached",
  ].join("\n");

  const result = await telegramApi<{ message_id: number }>("sendMessage", {
    chat_id: chatId,
    text: text.slice(0, 4000),
    reply_markup: keyboard(String(draft._id), chatId, nonces),
  });
  draft.telegramMessageId = result.message_id;
  await draft.save();
  return result;
}

export async function notifyAdministrator(chatId: string, text: string) {
  await telegramApi("sendMessage", { chat_id: chatId, text: text.slice(0, 4000) });
}

async function sendHelp(chatId: string) {
  await notifyAdministrator(
    chatId,
    [
      "CyberShield commands:",
      "/start /today /pending /approve /edit /regenerate /reject /calendar /status /help",
      "Use the inline buttons on each draft. Facebook and LinkedIn approvals are independent.",
      "Nothing is published without human approval of that exact text.",
    ].join("\n"),
  );
}

export async function handleTelegramUpdate(update: {
  message?: { chat: { id: number }; from?: { id: number }; text?: string };
  callback_query?: {
    id: string;
    from: { id: number };
    data?: string;
    message?: { chat: { id: number } };
  };
}) {
  await connectDatabase();

  if (update.callback_query) {
    const userId = String(update.callback_query.from.id);
    if (!(await isKnownTelegramUser(userId))) {
      await telegramApi("answerCallbackQuery", {
        callback_query_id: update.callback_query.id,
        text: "Unauthorised",
      });
      return;
    }
    const { parseCallbackData } = await import("@/lib/telegram/client");
    const parsed = parseCallbackData(update.callback_query.data ?? "");
    if (!parsed) {
      await telegramApi("answerCallbackQuery", {
        callback_query_id: update.callback_query.id,
        text: "Invalid callback",
      });
      return;
    }
    const owned = await ContentDraft.findById(parsed.draftId);
    if (!owned || !(await canApproveClient(userId, owned.clientId))) {
      await telegramApi("answerCallbackQuery", {
        callback_query_id: update.callback_query.id,
        text: "This draft belongs to another client",
      });
      return;
    }

    if (parsed.action === "view_sources") {
      const draft = await ContentDraft.findById(parsed.draftId);
      const sources = (draft?.sourceReferences ?? [])
        .map((item: { title?: string; url?: string }) => `${item.title}: ${item.url}`)
        .join("\n");
      await notifyAdministrator(userId, sources || "No sources stored for this draft.");
    } else if (parsed.action === "edit") {
      await rememberEdit(userId, parsed.draftId);
      await notifyAdministrator(userId, "Send the revision instructions for this draft as your next message.");
    } else {
      await applyApprovalDecision({
        draftId: parsed.draftId,
        decision: parsed.action as ApprovalDecision,
        telegramUserId: userId,
        telegramChatId: userId,
        nonce: parsed.nonce,
      });
      const queued = parsed.action === "edit" || parsed.action === "regenerate";
      await notifyAdministrator(
        userId,
        queued
          ? "Revision queued. The new draft will arrive when it is ready."
          : `Recorded ${parsed.action} for draft ${parsed.draftId}.`,
      );
    }

    await telegramApi("answerCallbackQuery", { callback_query_id: update.callback_query.id });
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
    const draftId = await takeEdit(userId);
    if (!draftId) return;
    const draft = await ContentDraft.findById(draftId);
    if (!draft || !(await canApproveClient(userId, draft.clientId))) {
      await notifyAdministrator(chatId, "This draft belongs to another client.");
      return;
    }
    await applyApprovalDecision({
      draftId,
      clientId: String(draft.clientId),
      decision: "edit",
      telegramUserId: userId,
      telegramChatId: chatId,
      notes: message.text,
    });
    await notifyAdministrator(chatId, "Revision queued. The new draft will arrive when it is ready.");
    return;
  }

  const command = message.text.split(" ")[0];
  try {
    if (command === "/start" || command === "/help") {
      await sendHelp(chatId);
    } else if (command === "/today" || command === "/pending") {
      const allowedClients = isAgency(userId)
        ? undefined
        : (await Client.find({ approvers: userId }).select("_id").lean()).map((item) => item._id);
      const drafts = await ContentDraft.find({
        ...(allowedClients ? { clientId: { $in: allowedClients } } : {}),
        status: command === "/pending" ? "pending_approval" : { $in: ["pending_approval", "approved"] },
        createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      }).limit(10);
      if (drafts.length === 0) {
        await notifyAdministrator(chatId, "No matching drafts.");
      }
      for (const draft of drafts) {
        if (draft.status === "pending_approval") {
          await sendDraftForApproval(String(draft._id), chatId);
        } else {
          await notifyAdministrator(chatId, `${draft.platform} ${draft.status}: ${draft.fullContent.slice(0, 300)}`);
        }
      }
    } else if (command === "/status") {
      const latest = await WorkflowRun.findOne(
        isAgency(userId) ? {} : { clientId: { $in: (await Client.find({ approvers: userId }).select("_id")).map((item) => item._id) } },
      ).sort({ createdAt: -1 });
      await notifyAdministrator(
        chatId,
        latest
          ? `Latest workflow ${latest.executionId}: ${latest.status} (${latest.currentStage ?? "n/a"})`
          : "No workflow runs yet.",
      );
    } else if (command === "/calendar") {
      const topics = await Topic.find(
        isAgency(userId) ? {} : { clientId: { $in: (await Client.find({ approvers: userId }).select("_id")).map((item) => item._id) } },
      )
        .sort({ createdAt: -1 })
        .limit(8);
      await notifyAdministrator(
        chatId,
        topics.map((topic) => `${topic.researchDate.toISOString().slice(0, 10)} — ${topic.title}`).join("\n") ||
          "No topics yet.",
      );
    } else if (["/approve", "/reject", "/regenerate", "/edit"].includes(command)) {
      await notifyAdministrator(chatId, "Open /pending and use the inline buttons for a specific platform draft.");
    } else {
      await sendHelp(chatId);
    }
  } catch (error) {
    logger.error({ err: error }, "Telegram command failed");
    await notifyAdministrator(chatId, error instanceof Error ? error.message : "Command failed");
  }
}

export async function pollTelegramUpdates(offset = 0): Promise<number> {
  const updates = await telegramApi<
    Array<{
      update_id: number;
      message?: { chat: { id: number }; from?: { id: number }; text?: string };
      callback_query?: {
        id: string;
        from: { id: number };
        data?: string;
        message?: { chat: { id: number } };
      };
    }>
  >("getUpdates", { offset, timeout: 20 });
  let next = offset;
  for (const update of updates) {
    await handleTelegramUpdate(update);
    next = update.update_id + 1;
  }
  return next;
}
