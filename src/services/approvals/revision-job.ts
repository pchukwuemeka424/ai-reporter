import { WorkflowRun } from "@/models/WorkflowRun";
import { reviseDraft } from "@/services/content/content.service";
import { ContentDraft } from "@/models/ContentDraft";
import { connectDatabase } from "@/lib/database/connection";
import { logger } from "@/lib/logging/logger";
import { hasLiveTelegramConfig } from "@/services/settings/settings.service";
import { notifyAdministrator, sendDraftForApproval } from "@/lib/telegram/bot";
import { FAILED_DRAFT_STATUSES, syncTelegramDraft } from "@/lib/telegram/status";

async function safely(action: () => Promise<unknown>, message: string, draftId: string) {
  try {
    await action();
    return true;
  } catch (error) {
    logger.warn({ err: error, draftId }, message);
    return false;
  }
}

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
  let revisionWorkflowId: string | undefined;
  let revised: Awaited<ReturnType<typeof reviseDraft>>;
  try {
    const { Topic } = await import("@/models/Topic");
    const topic = await Topic.findById(draft.topicId).select("title").lean();
    const workflow = await WorkflowRun.create({
      clientId: data.clientId,
      executionId: crypto.randomUUID(),
      type: "content-revision",
      status: "running",
      timezone: "UTC",
      startedAt: new Date(),
      triggeredBy: data.telegramUserId ? "telegram" : "manual",
      topicIds: topic ? [topic._id] : [],
    });
    revisionWorkflowId = String(workflow._id);
    revised = await reviseDraft({
      clientId: data.clientId,
      draftId: data.draftId,
      instructions: data.instructions,
      workflowRunId: revisionWorkflowId,
      administratorId: data.administratorId,
      telegramUserId: data.telegramUserId,
    });
  } catch (error) {
    logger.error({ err: error, draftId: data.draftId }, "Queued revision failed");
    if (revisionWorkflowId) {
      await WorkflowRun.updateOne(
        { _id: revisionWorkflowId },
        { $set: { status: "failed", error: error instanceof Error ? error.message : "Revision failed", completedAt: new Date() } },
      );
    }

    // If the new version was already saved, keep it and do not restore the superseded draft.
    const existingRevision = revisionWorkflowId
      ? await ContentDraft.findOne({
          clientId: data.clientId,
          parentDraftId: draft._id,
          workflowRunId: revisionWorkflowId,
        })
      : null;
    if (existingRevision) {
      await ContentDraft.updateOne(
        { _id: data.draftId, clientId: data.clientId, status: { $in: ["revision_requested", "regenerating"] } },
        { $set: { status: "revision_requested" } },
      );
      await syncTelegramDraft(data.draftId);
      if (data.telegramChatId) {
        await safely(
          () => sendDraftForApproval(String(existingRevision._id), data.telegramChatId!, { allowFailed: true }),
          "Could not send revised draft to Telegram",
          String(existingRevision._id),
        );
      }
      throw error;
    }

    const restored = await ContentDraft.findOneAndUpdate(
      { _id: data.draftId, clientId: data.clientId, status: { $in: ["revision_requested", "regenerating"] } },
      { $set: { status: data.previousStatus } },
      { returnDocument: "after" },
    );
    try {
      if (await hasLiveTelegramConfig()) {
        const chats = new Set<string>();
        if (data.telegramChatId) chats.add(data.telegramChatId);
        else {
          for (const message of draft.telegramMessages ?? []) chats.add(message.chatId);
        }
        for (const chatId of chats) {
          await safely(async () => {
            const canResend =
              restored &&
              (restored.status === "pending_approval" || FAILED_DRAFT_STATUSES.includes(restored.status));
            await notifyAdministrator(
              chatId,
              canResend
                ? "The revision could not be completed. The original draft has been restored below."
                : "The revision could not be completed. Try again.",
            );
          }, "Could not notify Telegram about failed revision", data.draftId);
          if (restored && (restored.status === "pending_approval" || FAILED_DRAFT_STATUSES.includes(restored.status))) {
            await safely(
              () => sendDraftForApproval(data.draftId, chatId, { allowFailed: true }),
              "Could not resend restored draft to Telegram",
              data.draftId,
            );
          }
        }
      }
    } catch (notifyError) {
      logger.warn({ err: notifyError, draftId: data.draftId }, "Could not notify Telegram about failed revision");
    }
    throw error;
  }

  await syncTelegramDraft(data.draftId);
  let deliveryError: unknown;
  try {
    if (data.telegramChatId && (await hasLiveTelegramConfig())) {
      const chatId = data.telegramChatId;
      const current = await ContentDraft.findById(revised._id);
      if (current && (current.status === "pending_approval" || FAILED_DRAFT_STATUSES.includes(current.status))) {
        const failed = FAILED_DRAFT_STATUSES.includes(current.status);
        if (failed) {
          await safely(
            () => notifyAdministrator(chatId, "Revision completed but did not pass fact-check, safety, or quality gates."),
            "Could not notify Telegram about failed checks",
            String(revised._id),
          );
        }
        await sendDraftForApproval(String(revised._id), chatId, { allowFailed: failed });
        const { recordLiveEvent } = await import("@/lib/live/events");
        await recordLiveEvent({
          clientId: data.clientId,
          workflowRunId: revisionWorkflowId,
          workflowType: "content-revision",
          from: "editorial-quality",
          to: "telegram",
          platform: revised.platform,
          status: "completed",
          summary: "Revised draft sent to Telegram for approval",
        });
      }
    }
  } catch (error) {
    deliveryError = error;
    logger.error({ err: error, draftId: String(revised._id) }, "Revised draft could not be sent to Telegram");
    if (data.telegramChatId) {
      await safely(
        () => notifyAdministrator(data.telegramChatId!, "The new draft was saved but could not be sent completely. Use /pending to retrieve it."),
        "Could not notify Telegram about delivery failure",
        String(revised._id),
      );
    }
  }

  await WorkflowRun.updateOne(
    { _id: revisionWorkflowId },
    {
      $set: {
        status: deliveryError ? "failed" : "completed",
        currentStage: "completed",
        completedAt: new Date(),
        draftIds: [revised._id],
        ...(deliveryError
          ? { error: deliveryError instanceof Error ? deliveryError.message : "Telegram delivery failed" }
          : {}),
      },
    },
  );
  if (deliveryError) throw deliveryError;
}
