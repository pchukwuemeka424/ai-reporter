import { displayStatus, platformsLabel, postPlatforms } from "@/lib/content/post-state";
import { composePostText, hashPostText } from "@/lib/content/post-text";
import { logger } from "@/lib/logging/logger";
import { createCallbackData, newNonce, telegramApi } from "@/lib/telegram/client";
import { Client } from "@/models/Client";
import { ContentDraft } from "@/models/ContentDraft";
import { Publication } from "@/models/Publication";
import { TelegramNonce } from "@/models/TelegramNonce";

export const FAILED_DRAFT_STATUSES = ["fact_check_failed", "safety_failed", "quality_failed"];

export type ReviewAction = "approve" | "edit" | "edit_text" | "regenerate" | "reject" | "view_sources" | "ask_delete" | "delete";

const LABELS: Record<ReviewAction, string> = {
  approve: "APPROVE",
  edit: "AI REWRITE",
  edit_text: "EDIT",
  regenerate: "REGENERATE",
  reject: "REJECT",
  view_sources: "VIEW SOURCES",
  ask_delete: "DELETE",
  delete: "CONFIRM DELETE",
};

export function platformName(platform: string): string {
  return platform === "linkedin" ? "LinkedIn" : platform === "facebook" ? "Facebook" : platform;
}

export function draftContentHash(draft: { fullContent: string }): string {
  return hashPostText(composePostText(draft));
}

interface StatusFields {
  status: string;
  scheduledDate?: string | null;
  approvalStatus?: string | null;
  approvalSource?: string | null;
  publishingStatus?: string | null;
  approvedAt?: Date | null;
  deletedAt?: Date | null;
}

/** A readable status for messages, for example "Approved via Telegram". */
export function describeStatus(draft: StatusFields): string {
  if (draft.deletedAt) return "Deleted";
  if (draft.status === "regenerating") return "Regenerating";
  if (draft.status === "revision_requested") return "Being rewritten";
  if (FAILED_DRAFT_STATUSES.includes(draft.status)) return `Failed review (${draft.status.replaceAll("_", " ")})`;
  const shown = displayStatus(draft);
  const via = draft.approvalSource ? ` via ${draft.approvalSource === "telegram" ? "Telegram" : "dashboard"}` : "";
  if (shown === "published") return "Published";
  if (shown === "rejected") return "Rejected";
  if (shown === "approved") {
    const publishing =
      draft.publishingStatus === "scheduled" ? ", scheduled" : draft.publishingStatus === "failed" ? ", publishing failed" : "";
    return `Approved${via}${publishing}`;
  }
  return "Pending approval";
}

function layoutFor(status: string): ReviewAction[][] {
  if (status === "pending_approval") {
    return [["approve", "reject"], ["edit_text", "edit"], ["regenerate", "view_sources"], ["ask_delete"]];
  }
  if (FAILED_DRAFT_STATUSES.includes(status)) return [["regenerate", "reject"], ["ask_delete"]];
  if (status === "rejected") return [["regenerate", "ask_delete"]];
  if (status === "approved") return [["edit_text", "ask_delete"]];
  if (status === "published" || status === "manually_published") return [["ask_delete"]];
  return [];
}

/** Issues single-use buttons bound to this text and this state of the post. */
export async function issueKeyboard(
  draft: { _id: unknown; status: string; fullContent: string },
  userId: string,
  rows: ReviewAction[][] = layoutFor(draft.status),
  ttlMs = 7 * 24 * 60 * 60 * 1000,
) {
  const draftId = String(draft._id);
  const contentHash = draftContentHash(draft);
  const records: Array<Record<string, unknown>> = [];
  const keyboard = rows.map((row) =>
    row.map((action) => {
      const nonce = newNonce();
      records.push({ nonce, draftId, action, telegramUserId: userId, contentHash, status: draft.status, expiresAt: new Date(Date.now() + ttlMs) });
      return { text: LABELS[action], callback_data: createCallbackData(action, draftId, nonce) };
    }),
  );
  if (records.length) await TelegramNonce.insertMany(records);
  return keyboard;
}

export async function approvalSummary(draftId: string): Promise<string> {
  const draft = await ContentDraft.findById(draftId).lean();
  if (!draft) return "Draft not found.";
  const name = platformsLabel(draft);
  const publications = await Publication.find({ draftId: draft._id, status: { $in: ["scheduled", "published"] } })
    .sort({ scheduledFor: 1 })
    .lean();
  const scheduled = publications.filter((item) => item.status === "scheduled");
  if (scheduled.length) {
    const client = await Client.findById(draft.clientId).select("timezone").lean();
    const timeZone = client?.timezone || "UTC";
    const format = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone });
    const when = scheduled.map((item) => `${platformName(item.platform)} at ${format.format(item.scheduledFor)}`).join(" and ");
    return `${name} draft approved and scheduled: ${when} (${timeZone}).`;
  }
  if (publications.length) return `${name} draft approved and published.`;
  if (draft.error) return `${name} draft approved. ${draft.error}`;
  const { SocialAccount } = await import("@/models/SocialAccount");
  const account = await SocialAccount.exists({ clientId: draft.clientId, platform: { $in: postPlatforms(draft) } });
  if (account) {
    return `${name} draft approved. It could not be scheduled automatically; the approved copy is saved in Content Studio.`;
  }
  return `${name} draft approved. No ${name} account is connected, so the approved copy is ready for manual posting.`;
}

function statusLabel(status: string): string {
  switch (status) {
    case "approved":
      return "APPROVED";
    case "rejected":
      return "REJECTED";
    case "regenerating":
      return "REGENERATING";
    case "revision_requested":
      return "REVISION REQUESTED";
    case "published":
    case "manually_published":
      return "PUBLISHED";
    default:
      return status.replaceAll("_", " ").toUpperCase();
  }
}

const findAny = (draftId: string) =>
  ContentDraft.findOne({ _id: draftId, deletedAt: { $not: { $lt: new Date(0) } } }).lean();

/** Updates every Telegram copy of a draft without affecting the saved decision. */
export async function syncTelegramDraft(draftId: string): Promise<void> {
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const draft = await findAny(draftId);
      if (!draft) return;
      const messages: Array<{ chatId: string; messageId: number; contentHash?: string }> = (draft.telegramMessages ?? []).map(
        (item: { chatId: string; messageId: number; contentHash?: string | null }) => ({
          chatId: item.chatId,
          messageId: item.messageId,
          contentHash: item.contentHash ?? undefined,
        }),
      );
      if (messages.length === 0 && draft.telegramMessageId) {
        const legacy = await TelegramNonce.findOne({ draftId: draft._id }).sort({ createdAt: -1 }).lean();
        if (legacy) {
          messages.push({ chatId: legacy.telegramUserId, messageId: draft.telegramMessageId, contentHash: undefined });
        }
      }
      if (messages.length === 0) return;

      const hash = draftContentHash(draft);
      const reviewable = draft.status === "pending_approval" || FAILED_DRAFT_STATUSES.includes(draft.status);
      const latestByChat = new Map(messages.map((message) => [message.chatId, message.messageId]));

      for (const message of messages) {
        const changed = Boolean(message.contentHash && message.contentHash !== hash);
        const latest = latestByChat.get(message.chatId) === message.messageId;
        let label: string | null = null;
        let actions = false;
        if (draft.deletedAt) label = "DELETED";
        else if (changed && !latest) label = "REPLACED BY A NEWER VERSION";
        else if (changed) label = "DRAFT CHANGED - USE /pending";
        else if (!reviewable) {
          label = statusLabel(draft.status);
          actions = latest;
        }
        if (!label) continue;
        try {
          const rows = actions ? await issueKeyboard(draft, message.chatId) : [];
          await telegramApi("editMessageReplyMarkup", {
            chat_id: message.chatId,
            message_id: message.messageId,
            reply_markup: {
              inline_keyboard: [[{ text: label, callback_data: `status:${draft._id}` }], ...rows],
            },
          });
        } catch (error) {
          const text = error instanceof Error ? error.message : String(error);
          if (!/message is not modified/i.test(text)) {
            logger.warn({ err: error, draftId }, "Could not update Telegram draft message");
          }
        }
      }

      const current = await findAny(draftId);
      if (
        !current ||
        (current.status === draft.status &&
          Boolean(current.deletedAt) === Boolean(draft.deletedAt) &&
          draftContentHash(current) === hash &&
          (current.telegramMessages?.length ?? 0) === (draft.telegramMessages?.length ?? 0))
      ) {
        return;
      }
    }
  } catch (error) {
    logger.warn({ err: error, draftId }, "Could not synchronize Telegram draft status");
  }
}
