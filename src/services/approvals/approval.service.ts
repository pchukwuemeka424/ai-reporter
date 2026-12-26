import { UserError } from "@/lib/errors";
import { connectDatabase } from "@/lib/database/connection";
import { canApplyDecision, nextStatusForDecision } from "@/lib/approvals/validation";
import { composePostText, hashPostText } from "@/lib/content/post-text";
import { logger } from "@/lib/logging/logger";
import { ContentApproval } from "@/models/ContentApproval";
import { ContentDraft } from "@/models/ContentDraft";
import { Publication } from "@/models/Publication";
import { TelegramNonce } from "@/models/TelegramNonce";
import { writeAuditLog } from "@/services/audit/audit.service";
import { getContentQueue } from "@/lib/queue/queues";
import { cancelPublicationForDraft, scheduleApprovedDraft } from "@/services/publishing/publish.service";
import type { ApprovalDecision, DraftStatus } from "@/types";

export async function applyApprovalDecision(input: {
  draftId: string;
  clientId?: string;
  decision: ApprovalDecision;
  administratorId?: string;
  telegramUserId?: string;
  telegramChatId?: string;
  notes?: string;
  nonce?: string;
}) {
  await connectDatabase();

  if (input.nonce) {
    const nonce = await TelegramNonce.findOne({ nonce: input.nonce, draftId: input.draftId });
    if (!nonce || nonce.usedAt || nonce.expiresAt.getTime() < Date.now()) {
      throw new UserError("Approval callback is invalid or has already been used");
    }
    if (input.telegramUserId && nonce.telegramUserId !== input.telegramUserId) {
      throw new UserError("Callback ownership validation failed");
    }
    nonce.usedAt = new Date();
    await nonce.save();
  }

  const draft = await ContentDraft.findOne({
    _id: input.draftId,
    ...(input.clientId ? { clientId: input.clientId } : {}),
  });
  if (!draft) throw new UserError("Draft not found", 404);
  const clientId = String(draft.clientId);

  if (!canApplyDecision(draft.status as DraftStatus, input.decision)) {
    throw new UserError(`This draft is "${draft.status.replaceAll("_", " ")}", so it cannot be changed with "${input.decision}"`);
  }

  if (input.decision === "approve" && (!draft.factCheckPassed || !draft.safetyPassed)) {
    throw new UserError("Unverified drafts cannot be approved");
  }

  await ContentApproval.create({
    clientId,
    contentId: draft._id,
    platform: draft.platform,
    administratorId: input.administratorId,
    telegramUserId: input.telegramUserId,
    decision: input.decision,
    notes: input.notes,
    callbackNonce: input.nonce,
    timestamp: new Date(),
  });

  if (input.decision === "view_sources") return draft;

  if (input.decision === "edit" || input.decision === "regenerate") {
    const instructions =
      input.notes ||
      (input.decision === "regenerate"
        ? "Generate an alternative version while preserving verified facts."
        : "Revise the post according to editorial judgement.");
    const previousStatus = draft.status;
    draft.status = input.decision === "edit" ? "revision_requested" : "regenerating";
    await draft.save();
    try {
      await getContentQueue().add("revise", {
        clientId,
        draftId: String(draft._id),
        decision: input.decision,
        instructions,
        previousStatus,
        administratorId: input.administratorId,
        telegramUserId: input.telegramUserId,
        telegramChatId: input.telegramChatId,
      });
    } catch (error) {
      draft.status = previousStatus;
      await draft.save();
      throw error;
    }
    await writeAuditLog({
      actorId: input.administratorId,
      actorType: input.telegramUserId ? "telegram" : "user",
      action: input.decision,
      resourceType: "content_draft",
      resourceId: String(draft._id),
    });
    return draft;
  }

  const next = nextStatusForDecision(input.decision);
  if (next) {
    draft.status = next;
    if (next === "approved") {
      draft.approvedAt = new Date();
      draft.approvedContentHash = hashPostText(composePostText(draft));
      if (input.administratorId) {
        draft.approvedBy = input.administratorId as unknown as typeof draft.approvedBy;
      }
    }
    await draft.save();
    if (next === "approved") {
      try {
        await scheduleApprovedDraft(String(draft._id), clientId);
      } catch (error) {
        logger.error({ err: error, draftId: String(draft._id) }, "Approved draft could not be scheduled");
      }
    }
    if (next === "rejected") {
      await cancelPublicationForDraft(String(draft._id));
    }
  }

  await writeAuditLog({
    actorId: input.administratorId,
    actorType: input.telegramUserId ? "telegram" : "user",
    action: input.decision,
    resourceType: "content_draft",
    resourceId: String(draft._id),
    details: { platform: draft.platform, notes: input.notes, clientId },
  });

  return draft;
}

export async function markManuallyPublished(input: {
  draftId: string;
  clientId: string;
  publishedAt: Date;
  platform: string;
  administratorId: string;
}) {
  await connectDatabase();
  const draft = await ContentDraft.findOne({ _id: input.draftId, clientId: input.clientId });
  if (!draft) throw new UserError("Draft not found", 404);
  if (draft.status !== "approved" && draft.status !== "manually_published") {
    throw new UserError("Only approved content can be marked as manually published");
  }
  const publication = await Publication.findOne({ draftId: draft._id, clientId: input.clientId });
  if (publication?.status === "publishing") {
    throw new UserError("This draft is being published. Wait for the result before marking it.");
  }
  if (publication?.status === "published" || publication?.status === "needs_attention") {
    throw new UserError("Check the publication record before marking this draft as published");
  }
  const contentHash = draft.approvedContentHash || hashPostText(composePostText(draft));
  if (publication) {
    publication.status = "published";
    publication.method = "manual";
    publication.publishedAt = input.publishedAt;
    publication.contentHash = contentHash;
    publication.error = undefined;
    await publication.save();
  } else {
    await Publication.create({
      clientId: input.clientId,
      draftId: draft._id,
      platform: draft.platform,
      scheduledFor: input.publishedAt,
      status: "published",
      method: "manual",
      contentHash,
      publishedAt: input.publishedAt,
    });
  }
  draft.status = "manually_published";
  draft.publishedAt = input.publishedAt;
  draft.publishedPlatform = input.platform;
  await draft.save();
  await TopicPublished(draft.topicId, input.clientId);
  await writeAuditLog({
    actorId: input.administratorId,
    actorType: "user",
    action: "manual_publish",
    resourceType: "content_draft",
    resourceId: String(draft._id),
    details: { platform: input.platform, publishedAt: input.publishedAt.toISOString() },
  });
  return draft;
}

async function TopicPublished(topicId: unknown, clientId: string) {
  const { Topic } = await import("@/models/Topic");
  await Topic.updateOne({ _id: topicId, clientId }, { $set: { status: "published", lastPublishedAt: new Date() } });
}
