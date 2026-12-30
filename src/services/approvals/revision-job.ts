import { WorkflowRun } from "@/models/WorkflowRun";
import { reviseDraft } from "@/services/content/content.service";
import { ContentDraft } from "@/models/ContentDraft";
import { connectDatabase } from "@/lib/database/connection";
import { GenerationRejectedError, UserError } from "@/lib/errors";
import { logger } from "@/lib/logging/logger";
import { redact } from "@/lib/live/events";
import { hasLiveTelegramConfig } from "@/services/settings/settings.service";
import { notifyAdministrator, sendDraftForApproval } from "@/lib/telegram/bot";
import { syncTelegramDraft } from "@/lib/telegram/status";

const REVISING = ["revision_requested", "regenerating"];

async function safely(action: () => Promise<unknown>, message: string, draftId: string) {
  try {
    await action();
    return true;
  } catch (error) {
    logger.warn({ err: error, draftId }, message);
    return false;
  }
}

function reasonFor(error: unknown): string {
  if (error instanceof GenerationRejectedError) return `The new version did not pass review: ${redact(error.message).slice(0, 500)}`;
  if (error instanceof UserError) return redact(error.message);
  if (error instanceof Error && /budget|cost|spend|limit/i.test(error.message)) return redact(error.message).slice(0, 300);
  return "The rewrite could not be completed.";
}

export async function runRevisionJob(data: {
  clientId: string;
  draftId: string;
  decision?: string;
  instructions: string;
  previousStatus: string;
  requestedAt?: string;
  administratorId?: string;
  telegramUserId?: string;
  telegramChatId?: string;
}) {
  await connectDatabase();
  const claim = {
    _id: data.draftId,
    clientId: data.clientId,
    status: { $in: REVISING },
    ...(data.requestedAt ? { revisionRequestedAt: new Date(data.requestedAt) } : {}),
  };
  const draft = await ContentDraft.findOne(claim);
  if (!draft) return;
  const chats = new Set<string>();
  if (data.telegramChatId) chats.add(data.telegramChatId);
  else for (const message of draft.telegramMessages ?? []) chats.add(message.chatId);

  let revisionWorkflowId: string | undefined;
  let revised: Awaited<ReturnType<typeof reviseDraft>> | null = null;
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
      mode: (data.decision ?? (draft.status === "regenerating" ? "regenerate" : "edit")) === "regenerate" ? "regenerate" : "edit",
      previousStatus: data.previousStatus,
      administratorId: data.administratorId,
      telegramUserId: data.telegramUserId,
    });
  } catch (error) {
    logger.error({ err: error, draftId: data.draftId }, "Queued revision failed");
    // The new version may have been saved before a later step failed.
    revised = revisionWorkflowId
      ? await ContentDraft.findOne({ _id: data.draftId, clientId: data.clientId, workflowRunId: revisionWorkflowId, status: "pending_approval" })
      : null;
    if (!revised) {
      if (revisionWorkflowId) {
        await WorkflowRun.updateOne(
          { _id: revisionWorkflowId },
          { $set: { status: "failed", error: error instanceof Error ? error.message : "Revision failed", completedAt: new Date() } },
        );
      }
      const reason = `${reasonFor(error).replace(/[.\s]+$/, "")}. The previous version was kept.`;
      const restored = await ContentDraft.findOneAndUpdate(
        claim,
        { $set: { status: draft.revisionFrom || data.previousStatus, error: reason }, $unset: { revisionFrom: "", revisionRequestedAt: "" } },
        { returnDocument: "after" },
      );
      if (restored) {
        await syncTelegramDraft(data.draftId);
        if (chats.size && (await hasLiveTelegramConfig().catch(() => false))) {
          for (const chatId of chats) {
            await safely(() => notifyAdministrator(chatId, reason), "Could not notify Telegram about failed revision", data.draftId);
            await safely(
              () => sendDraftForApproval(data.draftId, chatId, { allowFailed: true, allowAny: true }),
              "Could not resend restored draft to Telegram",
              data.draftId,
            );
          }
        }
      }
      if (error instanceof GenerationRejectedError) return;
      throw error;
    }
  }

  await syncTelegramDraft(data.draftId);
  let deliveryError: unknown;
  try {
    if (chats.size && (await hasLiveTelegramConfig())) {
      const current = await ContentDraft.findById(data.draftId);
      if (current?.status === "pending_approval") {
        for (const chatId of chats) await sendDraftForApproval(data.draftId, chatId);
        const { recordLiveEvent } = await import("@/lib/live/events");
        await recordLiveEvent({
          clientId: data.clientId,
          workflowRunId: revisionWorkflowId,
          workflowType: "content-revision",
          from: "editorial-quality",
          to: "telegram",
          status: "completed",
          summary: "Revised draft sent to Telegram for approval",
        });
      }
    }
  } catch (error) {
    deliveryError = error;
    logger.error({ err: error, draftId: data.draftId }, "Revised draft could not be sent to Telegram");
    if (data.telegramChatId) {
      await safely(
        () => notifyAdministrator(data.telegramChatId!, "The new draft was saved but could not be sent completely. Use /pending to retrieve it."),
        "Could not notify Telegram about delivery failure",
        data.draftId,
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
