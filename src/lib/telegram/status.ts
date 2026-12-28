import { composePostText, hashPostText } from "@/lib/content/post-text";
import { logger } from "@/lib/logging/logger";
import { telegramApi } from "@/lib/telegram/client";
import { Client } from "@/models/Client";
import { ContentDraft } from "@/models/ContentDraft";
import { Publication } from "@/models/Publication";
import { TelegramNonce } from "@/models/TelegramNonce";

export const FAILED_DRAFT_STATUSES = ["fact_check_failed", "safety_failed", "quality_failed"];

export function platformName(platform: string): string {
  return platform === "linkedin" ? "LinkedIn" : platform === "facebook" ? "Facebook" : platform;
}

export function draftContentHash(draft: { fullContent: string }): string {
  return hashPostText(composePostText(draft));
}

export async function approvalSummary(draftId: string): Promise<string> {
  const draft = await ContentDraft.findById(draftId).lean();
  if (!draft) return "Draft not found.";
  const name = platformName(draft.platform);
  const publication = await Publication.findOne({ draftId: draft._id }).lean();
  if (publication?.status === "scheduled") {
    const client = await Client.findById(draft.clientId).select("timezone").lean();
    const timeZone = client?.timezone || "UTC";
    const when = new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    }).format(publication.scheduledFor);
    return `${name} draft approved and scheduled for ${when} (${timeZone}).`;
  }
  if (publication?.status === "published") return `${name} draft approved and published.`;
  const { SocialAccount } = await import("@/models/SocialAccount");
  const account = await SocialAccount.exists({ clientId: draft.clientId, platform: draft.platform });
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

/** Updates every Telegram copy of a draft without affecting the saved decision. */
export async function syncTelegramDraft(draftId: string): Promise<void> {
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const draft = await ContentDraft.findById(draftId).lean();
      if (!draft) return;
      const messages = (draft.telegramMessages ?? []).map((item: { chatId: string; messageId: number; contentHash?: string | null }) => ({
        chatId: item.chatId,
        messageId: item.messageId,
        contentHash: item.contentHash ?? undefined,
      }));
      if (messages.length === 0 && draft.telegramMessageId) {
        const legacy = await TelegramNonce.findOne({ draftId: draft._id }).sort({ createdAt: -1 }).lean();
        if (legacy) {
          messages.push({ chatId: legacy.telegramUserId, messageId: draft.telegramMessageId, contentHash: undefined });
        }
      }
      if (messages.length === 0) return;

      const hash = draftContentHash(draft);
      const newer = await ContentDraft.exists({
        clientId: draft.clientId,
        topicId: draft.topicId,
        platform: draft.platform,
        revisionNumber: { $gt: draft.revisionNumber ?? 1 },
      });
      const reviewable = draft.status === "pending_approval" || FAILED_DRAFT_STATUSES.includes(draft.status);

      for (const message of messages) {
        let label: string | null = null;
        if (newer) label = "REPLACED BY A NEWER VERSION";
        else if (!reviewable) label = statusLabel(draft.status);
        else if (message.contentHash && message.contentHash !== hash) label = "DRAFT CHANGED - USE /pending";
        if (!label) continue;
        try {
          await telegramApi("editMessageReplyMarkup", {
            chat_id: message.chatId,
            message_id: message.messageId,
            reply_markup: {
              inline_keyboard: [[{ text: label, callback_data: `status:${draft._id}` }]],
            },
          });
        } catch (error) {
          const text = error instanceof Error ? error.message : String(error);
          if (!/message is not modified/i.test(text)) {
            logger.warn({ err: error, draftId }, "Could not update Telegram draft message");
          }
        }
      }

      const current = await ContentDraft.findById(draftId).lean();
      if (
        !current ||
        (current.status === draft.status &&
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
