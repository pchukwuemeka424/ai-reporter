import { UserError } from "@/lib/errors";
import { connectDatabase } from "@/lib/database/connection";
import { canApplyDecision, nextStatusForDecision } from "@/lib/approvals/validation";
import { composePostText, hashPostText } from "@/lib/content/post-text";
import { isImproving } from "@/lib/content/improvement";
import { logger } from "@/lib/logging/logger";
import { ContentApproval } from "@/models/ContentApproval";
import { ContentDraft } from "@/models/ContentDraft";
import { EditorialFeedback } from "@/models/EditorialFeedback";
import { Publication } from "@/models/Publication";
import { TelegramNonce } from "@/models/TelegramNonce";
import { writeAuditLog } from "@/services/audit/audit.service";
import { getContentQueue } from "@/lib/queue/queues";
import { sendApprovedCopyEmail } from "@/services/mail/mail.service";
import { cancelPublicationForDraft, scheduleApprovedDraft } from "@/services/publishing/publish.service";
import type { ApprovalDecision, DraftStatus } from "@/types";

export class StaleTelegramDraftError extends UserError {
  constructor() {
    super("This draft changed after it was sent to Telegram. Review the current version.", 409);
    this.name = "StaleTelegramDraftError";
  }
}

export async function validateTelegramNonce(input: {
  draftId: string;
  nonce: string;
  action: string;
  telegramUserId?: string;
}) {
  const nonce = await TelegramNonce.findOne({ nonce: input.nonce, draftId: input.draftId });
  if (!nonce || nonce.usedAt || nonce.expiresAt.getTime() < Date.now()) {
    throw new UserError("Approval callback is invalid or has already been used");
  }
  if (input.telegramUserId && nonce.telegramUserId !== input.telegramUserId) {
    throw new UserError("Callback ownership validation failed");
  }
  if (nonce.action !== input.action) {
    throw new UserError("Approval callback is invalid for this action");
  }
  return nonce;
}

async function syncTelegram(draftId: string) {
  try {
    const { syncTelegramDraft } = await import("@/lib/telegram/status");
    await syncTelegramDraft(draftId);
  } catch (error) {
    logger.warn({ err: error, draftId }, "Could not synchronize Telegram draft status");
  }
}

export async function applyApprovalDecision(input: {
  draftId: string;
  clientId?: string;
  decision: ApprovalDecision;
  administratorId?: string;
  telegramUserId?: string;
  telegramChatId?: string;
  notes?: string;
  nonce?: string;
  expectedContentHash?: string;
}) {
  await connectDatabase();

  const nonce = input.nonce
    ? await validateTelegramNonce({
        draftId: input.draftId,
        nonce: input.nonce,
        action: input.decision,
        telegramUserId: input.telegramUserId,
      })
    : null;

  const draft = await ContentDraft.findOne({
    _id: input.draftId,
    ...(input.clientId ? { clientId: input.clientId } : {}),
  });
  if (!draft) throw new UserError("Draft not found", 404);
  const clientId = String(draft.clientId);

  if (input.decision !== "view_sources" && isImproving(draft.improvement)) {
    throw new UserError("This post is being improved. Wait for it to finish before changing it.", 409);
  }
  if (!canApplyDecision(draft.status as DraftStatus, input.decision)) {
    throw new UserError(`This draft is "${draft.status.replaceAll("_", " ")}", so it cannot be changed with "${input.decision}"`);
  }

  const contentHash = hashPostText(composePostText(draft));
  if (input.expectedContentHash && input.expectedContentHash !== contentHash) {
    throw new StaleTelegramDraftError();
  }
  if (nonce && input.decision !== "view_sources") {
    let stale = false;
    if (nonce.contentHash) {
      stale = nonce.contentHash !== contentHash;
    } else {
      stale = Boolean(
        await EditorialFeedback.exists({
          draftId: draft._id,
          revisionInstructions: "Direct text edit",
          createdAt: { $gt: nonce.createdAt },
        }),
      );
    }
    if (stale) throw new StaleTelegramDraftError();
  }

  if (input.decision === "approve" && (!draft.factCheckPassed || !draft.safetyPassed)) {
    throw new UserError("Unverified drafts cannot be approved");
  }

  const approvalRecord = {
    clientId,
    contentId: draft._id,
    platform: draft.platform,
    administratorId: input.administratorId,
    telegramUserId: input.telegramUserId,
    decision: input.decision,
    notes: input.notes,
    callbackNonce: input.nonce,
    timestamp: new Date(),
  };

  if (input.decision === "view_sources") {
    if (nonce) {
      const claimed = await TelegramNonce.findOneAndUpdate(
        { _id: nonce._id, usedAt: null, expiresAt: { $gte: new Date() } },
        { $set: { usedAt: new Date() } },
      );
      if (!claimed) throw new UserError("Approval callback is invalid or has already been used");
    }
    await ContentApproval.create(approvalRecord);
    return draft;
  }

  const next = nextStatusForDecision(input.decision);
  if (!next) throw new UserError("Unsupported approval decision");

  const claimedAt = new Date();
  if (nonce) {
    const claimed = await TelegramNonce.findOneAndUpdate(
      { _id: nonce._id, usedAt: null, expiresAt: { $gte: claimedAt } },
      { $set: { usedAt: claimedAt } },
    );
    if (!claimed) throw new UserError("Approval callback is invalid or has already been used");
  }

  const releaseNonce = async () => {
    if (nonce) {
      await TelegramNonce.updateOne(
        { _id: nonce._id, usedAt: claimedAt },
        { $unset: { usedAt: "" } },
      );
    }
  };

  const previousStatus = draft.status;
  const changes: Record<string, unknown> = { status: next };
  if (next === "approved") {
    changes.approvedAt = new Date();
    changes.approvedContentHash = contentHash;
    if (input.administratorId) changes.approvedBy = input.administratorId;
  }

  let updated;
  try {
    updated = await ContentDraft.findOneAndUpdate(
      {
        _id: draft._id,
        clientId: draft.clientId,
        status: previousStatus,
        fullContent: draft.fullContent,
        ...(input.decision === "approve" ? { factCheckPassed: true, safetyPassed: true } : {}),
        $or: [
          { "improvement.status": { $ne: "running" } },
          { "improvement.expiresAt": { $lte: claimedAt } },
          { "improvement.expiresAt": null },
        ],
      },
      { $set: changes },
      { returnDocument: "after", runValidators: true },
    );
  } catch (error) {
    await releaseNonce();
    throw error;
  }
  if (!updated) {
    await releaseNonce();
    const current = await ContentDraft.findById(draft._id).lean();
    if (
      nonce &&
      current &&
      canApplyDecision(current.status as DraftStatus, input.decision) &&
      hashPostText(composePostText(current)) !== contentHash
    ) {
      throw new StaleTelegramDraftError();
    }
    throw new UserError("This draft was changed by another action. Use /pending to review current drafts.", 409);
  }

  let approvalId: unknown;
  const rollback = async () => {
    const restore: Record<string, unknown> = { status: previousStatus };
    const unset: Record<string, string> = {};
    if (next === "approved") {
      if (draft.approvedAt) restore.approvedAt = draft.approvedAt;
      else unset.approvedAt = "";
      if (draft.approvedContentHash) restore.approvedContentHash = draft.approvedContentHash;
      else unset.approvedContentHash = "";
      if (draft.approvedBy) restore.approvedBy = draft.approvedBy;
      else unset.approvedBy = "";
    }
    await ContentDraft.updateOne(
      { _id: draft._id, status: next },
      {
        $set: restore,
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
      },
    );
    if (approvalId) await ContentApproval.deleteOne({ _id: approvalId });
    await releaseNonce();
  };

  try {
    const approval = await ContentApproval.create(approvalRecord);
    approvalId = approval._id;
  } catch (error) {
    await rollback();
    throw error;
  }

  const audit = async (details?: Record<string, unknown>) => {
    try {
      await writeAuditLog({
        actorId: input.administratorId,
        actorType: input.telegramUserId ? "telegram" : "user",
        action: input.decision,
        resourceType: "content_draft",
        resourceId: String(draft._id),
        ...(details ? { details } : {}),
      });
    } catch (error) {
      logger.error({ err: error, draftId: String(draft._id) }, "Could not record approval audit log");
    }
  };

  if (input.decision === "edit" || input.decision === "regenerate") {
    const instructions =
      input.notes ||
      (input.decision === "regenerate"
        ? "Generate an alternative version while preserving verified facts."
        : "Revise the post according to editorial judgement.");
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
      await rollback();
      throw error;
    }
    await audit();
    await syncTelegram(String(draft._id));
    return (await ContentDraft.findById(draft._id)) ?? updated;
  }

  try {
    if (next === "approved") {
      try {
        await scheduleApprovedDraft(String(draft._id), clientId);
      } catch (error) {
        logger.error({ err: error, draftId: String(draft._id) }, "Approved draft could not be scheduled");
      }
      try {
        await sendApprovedCopyEmail(updated);
      } catch (error) {
        logger.error({ err: error, draftId: String(draft._id) }, "Approved copy email could not be sent");
      }
    }
    if (next === "rejected") {
      await cancelPublicationForDraft(String(draft._id));
    }

    await audit({ platform: draft.platform, notes: input.notes, clientId });
  } finally {
    await syncTelegram(String(draft._id));
  }

  return updated;
}

export async function markManuallyPublished(input: {
  draftId: string;
  clientId: string;
  publishedAt: Date;
  platform: string;
  administratorId?: string;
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
  await syncTelegram(String(draft._id));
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
