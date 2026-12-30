import { UserError } from "@/lib/errors";
import { connectDatabase } from "@/lib/database/connection";
import { canApplyDecision, nextStatusForDecision } from "@/lib/approvals/validation";
import { composePostText, hashPostText } from "@/lib/content/post-text";
import { formatInTimeZone } from "date-fns-tz";
import { isImproving } from "@/lib/content/improvement";
import { dailyKeyFor, isCalendarDate, notImproving, notPublishing, postPlatforms, shiftDate } from "@/lib/content/post-state";
import { Client } from "@/models/Client";
import { ScheduledJob } from "@/models/ScheduledJob";
import { SignOffLink } from "@/models/SignOffLink";
import { logger } from "@/lib/logging/logger";
import { ContentApproval } from "@/models/ContentApproval";
import { ContentDraft } from "@/models/ContentDraft";
import { EditorialFeedback } from "@/models/EditorialFeedback";
import { Publication } from "@/models/Publication";
import { TelegramNonce } from "@/models/TelegramNonce";
import { writeAuditLog } from "@/services/audit/audit.service";
import { getContentQueue } from "@/lib/queue/queues";
import { sendApprovedCopyEmail } from "@/services/mail/mail.service";
import { cancelPublicationForDraft, scheduleApprovedDraft, syncPublishingState } from "@/services/publishing/publish.service";
import type { ApprovalDecision, ApprovalSource, DraftStatus } from "@/types";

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
  source?: ApprovalSource;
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
    // A button issued before a rejection cannot regenerate the rejected post.
    if (draft.status === "rejected" && nonce.status !== "rejected") {
      throw new UserError('This draft is "rejected". Use the REGENERATE button shown after the rejection, or open /today.');
    }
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

  const source: ApprovalSource = input.source ?? (input.telegramUserId || input.nonce ? "telegram" : "dashboard");
  const approvalRecord = {
    clientId,
    contentId: draft._id,
    platform: draft.platform ?? undefined,
    platforms: postPlatforms(draft),
    source,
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
  if (next === "revision_requested" || next === "regenerating") {
    changes.revisionFrom = previousStatus;
    changes.revisionRequestedAt = claimedAt;
  }
  if (next === "approved") {
    changes.approvalSource = source;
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
        ...notImproving(claimedAt),
      },
      { $set: changes, $unset: { error: "" } },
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
    if (draft.error) restore.error = draft.error;
    if (changes.revisionFrom) {
      unset.revisionFrom = "";
      unset.revisionRequestedAt = "";
    }
    if (next === "approved") {
      if (draft.approvalSource) restore.approvalSource = draft.approvalSource;
      else unset.approvalSource = "";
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
        ? "Generate a new version on the same subject while preserving verified facts."
        : "Revise the post according to editorial judgement.");
    try {
      await getContentQueue().add("revise", {
        clientId,
        draftId: String(draft._id),
        decision: input.decision,
        instructions,
        previousStatus,
        requestedAt: claimedAt.toISOString(),
        administratorId: input.administratorId,
        telegramUserId: input.telegramUserId,
        telegramChatId: input.telegramChatId,
      }, { attempts: 1 });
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

    await audit({ platforms: postPlatforms(draft), source, notes: input.notes, clientId });
  } finally {
    await syncTelegram(String(draft._id));
  }

  return (await ContentDraft.findById(draft._id)) ?? updated;
}

/** Records that an approved post went out by hand. Without a platform, every remaining platform is marked. */
export async function markManuallyPublished(input: {
  draftId: string;
  clientId: string;
  publishedAt: Date;
  platform?: string;
  administratorId?: string;
}) {
  await connectDatabase();
  const draft = await ContentDraft.findOne({ _id: input.draftId, clientId: input.clientId });
  if (!draft) throw new UserError("Draft not found", 404);
  if (!["approved", "manually_published", "published"].includes(draft.status)) {
    throw new UserError("Only approved content can be marked as manually published");
  }
  const intended: string[] = postPlatforms(draft);
  const chosen = input.platform && ["facebook", "linkedin"].includes(input.platform) ? [input.platform] : intended;
  const publications = await Publication.find({ draftId: draft._id, clientId: input.clientId, platform: { $in: chosen } });
  if (publications.some((item) => item.status === "publishing")) {
    throw new UserError("This draft is being published. Wait for the result before marking it.");
  }
  const open = chosen.filter((platform) => {
    const publication = publications.find((item) => item.platform === platform);
    return publication?.status !== "published" && publication?.status !== "needs_attention";
  });
  if (!open.length || (chosen.length > 1 && publications.some((item) => item.status === "needs_attention"))) {
    throw new UserError("Check the publication record before marking this draft as published");
  }
  const contentHash = draft.approvedContentHash || hashPostText(composePostText(draft));
  for (const platform of open) {
    const publication = publications.find((item) => item.platform === platform);
    const fields = { status: "published", method: "manual", publishedAt: input.publishedAt, contentHash };
    if (publication) {
      const marked = await Publication.updateOne(
        { _id: publication._id, status: publication.status },
        { $set: fields, $unset: { error: "" } },
      );
      if (!marked.matchedCount) throw new UserError("This draft is being published. Wait for the result before marking it.");
    } else {
      await Publication.create({ clientId: input.clientId, draftId: draft._id, platform, scheduledFor: input.publishedAt, ...fields });
    }
  }
  await ContentDraft.updateOne({ _id: draft._id }, { $set: { publishedAt: draft.publishedAt ?? input.publishedAt } });
  await syncPublishingState(draft._id);
  await syncTelegram(String(draft._id));
  await writeAuditLog({
    actorId: input.administratorId,
    actorType: "user",
    action: "manual_publish",
    resourceType: "content_draft",
    resourceId: String(draft._id),
    details: { platforms: open, publishedAt: input.publishedAt.toISOString() },
  });
  return (await ContentDraft.findById(draft._id)) ?? draft;
}

/**
 * Removes a post from every view and frees its date. The record is kept so
 * later posts are still checked against it and the scheduler leaves the date empty.
 */
export async function deleteDraft(input: {
  draftId: string;
  clientId?: string;
  administratorId?: string;
  telegramUserId?: string;
  nonce?: string;
}) {
  await connectDatabase();
  const nonce = input.nonce
    ? await validateTelegramNonce({ draftId: input.draftId, nonce: input.nonce, action: "delete", telegramUserId: input.telegramUserId })
    : null;
  const draft = await ContentDraft.findOne({ _id: input.draftId, ...(input.clientId ? { clientId: input.clientId } : {}) });
  if (!draft) throw new UserError("Draft not found", 404);
  if (nonce?.contentHash && nonce.contentHash !== hashPostText(composePostText(draft))) throw new StaleTelegramDraftError();

  const now = new Date();
  if (nonce) {
    const claimed = await TelegramNonce.findOneAndUpdate({ _id: nonce._id, usedAt: null }, { $set: { usedAt: now } });
    if (!claimed) throw new UserError("Approval callback is invalid or has already been used");
  }
  const deleted = await ContentDraft.findOneAndUpdate(
    { _id: draft._id, clientId: draft.clientId, deletedAt: null, fullContent: draft.fullContent, ...notPublishing(now) },
    {
      $set: { deletedAt: now },
      $unset: { dailyKey: "", revisionFrom: "", revisionRequestedAt: "", improvement: "", publishLockUntil: "" },
    },
    { returnDocument: "after" },
  );
  if (!deleted) {
    if (nonce) await TelegramNonce.updateOne({ _id: nonce._id }, { $unset: { usedAt: "" } });
    throw new UserError("This post is being published or has just changed. Try again in a moment.", 409);
  }

  const cancelled = await Publication.updateMany(
    { draftId: draft._id, status: { $in: ["scheduled", "failed", "needs_attention"] } },
    { $set: { status: "cancelled", error: "The post was deleted" } },
  );
  if (cancelled.modifiedCount && deleted.publishingStatus !== "published") {
    await ContentDraft.updateOne({ _id: draft._id, deletedAt: now }, { $set: { publishingStatus: "cancelled" } });
  }
  await TelegramNonce.updateMany({ draftId: draft._id, usedAt: null }, { $set: { usedAt: now } });
  await SignOffLink.deleteMany({ draftId: draft._id });

  const source: ApprovalSource = input.telegramUserId || input.nonce ? "telegram" : "dashboard";
  try {
    await ContentApproval.create({
      clientId: draft.clientId,
      contentId: draft._id,
      platform: draft.platform ?? undefined,
      platforms: postPlatforms(draft),
      source,
      administratorId: input.administratorId,
      telegramUserId: input.telegramUserId,
      decision: "delete",
      callbackNonce: input.nonce,
      timestamp: now,
    });
    await writeAuditLog({
      actorId: input.administratorId,
      actorType: source === "telegram" ? "telegram" : "user",
      action: "delete",
      resourceType: "content_draft",
      resourceId: String(draft._id),
      details: { clientId: String(draft.clientId), scheduledDate: draft.scheduledDate, status: draft.status, source },
    });
  } catch (error) {
    logger.error({ err: error, draftId: String(draft._id) }, "Could not record post deletion");
  }
  await syncTelegram(String(draft._id));
  return deleted;
}

/** Moves an unpublished post to another free date. */
export async function moveDraft(input: { draftId: string; clientId: string; date: string; administratorId?: string }) {
  await connectDatabase();
  if (!isCalendarDate(input.date)) throw new UserError("Choose a valid date");
  const draft = await ContentDraft.findOne({ _id: input.draftId, clientId: input.clientId });
  if (!draft) throw new UserError("Draft not found", 404);
  if (["published", "manually_published"].includes(draft.status)) throw new UserError("A published post cannot be moved");
  if (["revision_requested", "regenerating"].includes(draft.status) || isImproving(draft.improvement)) {
    throw new UserError("This post is being rewritten. Wait for it to finish before moving it.", 409);
  }
  const client = await Client.findById(input.clientId).select("timezone").lean();
  const today = formatInTimeZone(new Date(), client?.timezone || "Europe/London", "yyyy-MM-dd");
  if (input.date < today) throw new UserError("Choose today or a later date");
  if (input.date > shiftDate(today, 90)) throw new UserError("Choose a date within the next 90 days");
  if (input.date === draft.scheduledDate) return draft;
  if (await Publication.exists({ draftId: draft._id, status: { $in: ["publishing", "published", "needs_attention"] } })) {
    throw new UserError("Check this post's publication record before moving it", 409);
  }
  if (await ScheduledJob.exists({ jobKey: `daily-${input.clientId}-${input.date}`, status: { $in: ["queued", "running"] } })) {
    throw new UserError(`A post is already being generated for ${input.date}`, 409);
  }

  const moved = await ContentDraft.findOneAndUpdate(
    { _id: draft._id, clientId: input.clientId, status: draft.status, ...notPublishing(), ...notImproving() },
    {
      $set: { scheduledDate: input.date, dailyKey: dailyKeyFor(input.clientId, input.date) },
      $unset: { error: "", publishingStatus: "" },
    },
    { returnDocument: "after" },
  ).catch((error: unknown) => {
    if ((error as { code?: number }).code === 11000) throw new UserError(`A post already exists for ${input.date}`, 409);
    throw error;
  });
  if (!moved) throw new UserError("This post is being published or has just changed. Try again in a moment.", 409);

  await cancelPublicationForDraft(String(draft._id));
  if (moved.status === "approved") await scheduleApprovedDraft(String(draft._id), input.clientId);
  await writeAuditLog({
    actorId: input.administratorId,
    actorType: "user",
    action: "move",
    resourceType: "content_draft",
    resourceId: String(draft._id),
    details: { from: draft.scheduledDate, to: input.date },
  });
  await syncTelegram(String(draft._id));
  return (await ContentDraft.findById(draft._id)) ?? moved;
}

/** Restores posts whose rewrite was lost, for example when a worker stopped. */
export async function recoverStaleRevisions(now = new Date()): Promise<number> {
  await connectDatabase();
  const stale = await ContentDraft.find({
    status: { $in: ["revision_requested", "regenerating"] },
    revisionRequestedAt: { $lte: new Date(now.getTime() - 60 * 60_000) },
  }).lean();
  let recovered = 0;
  for (const draft of stale) {
    const result = await ContentDraft.updateOne(
      { _id: draft._id, status: draft.status, revisionRequestedAt: draft.revisionRequestedAt },
      {
        $set: { status: draft.revisionFrom || "pending_approval", error: "The rewrite was interrupted. The previous version was kept." },
        $unset: { revisionFrom: "", revisionRequestedAt: "" },
      },
    );
    if (result.modifiedCount) {
      recovered += 1;
      await syncTelegram(String(draft._id));
    }
  }
  return recovered;
}
