import { reviseDraft } from "@/services/content/content.service";
import { ContentDraft } from "@/models/ContentDraft";
import { connectDatabase } from "@/lib/database/connection";
import { logger } from "@/lib/logging/logger";
import { hasTelegramConfig } from "@/config/env";
import { notifyAdministrator, sendDraftForApproval } from "@/lib/telegram/bot";

export async function runRevisionJob(data: {
  clientId: string;
  draftId: string;
  instructions: string;
  previousStatus: string;
  administratorId?: string;
  telegramUserId?: string;
  telegramChatId?: string;
}) {
  await connectDatabase();
  const draft = await ContentDraft.findOne({ _id: data.draftId, clientId: data.clientId });
  if (!draft) return;
  try {
    const revised = await reviseDraft({
      clientId: data.clientId,
      draftId: data.draftId,
      instructions: data.instructions,
      workflowRunId: String(draft.workflowRunId ?? draft._id),
      administratorId: data.administratorId,
      telegramUserId: data.telegramUserId,
    });
    if (data.telegramChatId && hasTelegramConfig()) {
      if (revised.status === "pending_approval") {
        await sendDraftForApproval(String(revised._id), data.telegramChatId);
      } else {
        await notifyAdministrator(
          data.telegramChatId,
          "Revision completed but did not pass fact-check, safety, or quality gates.",
        );
      }
    }
  } catch (error) {
    logger.error({ err: error, draftId: data.draftId }, "Queued revision failed");
    await ContentDraft.updateOne(
      { _id: data.draftId, clientId: data.clientId, status: { $in: ["revision_requested", "regenerating"] } },
      { $set: { status: data.previousStatus } },
    );
    if (data.telegramChatId && hasTelegramConfig()) {
      await notifyAdministrator(data.telegramChatId, "The revision could not be completed. Try again.");
    }
    throw error;
  }
}
