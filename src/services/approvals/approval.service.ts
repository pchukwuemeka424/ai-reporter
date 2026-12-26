import { UserError } from "@/lib/errors";
import { connectDatabase } from "@/lib/database/connection";
import { canApplyDecision, nextStatusForDecision } from "@/lib/approvals/validation";
import { ContentApproval } from "@/models/ContentApproval";
import { ContentDraft } from "@/models/ContentDraft";
import { TelegramNonce } from "@/models/TelegramNonce";
import { writeAuditLog } from "@/services/audit/audit.service";
import { reviseDraft } from "@/services/content/content.service";
import type { ApprovalDecision, DraftStatus } from "@/types";

export async function applyApprovalDecision(input: {
  draftId: string;
  clientId?: string;
  decision: ApprovalDecision;
  administratorId?: string;
  telegramUserId?: string;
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
    const revised = await reviseDraft({
      clientId,
      draftId: String(draft._id),
      instructions,
      workflowRunId: String(draft.workflowRunId ?? crypto.randomUUID()),
      administratorId: input.administratorId,
      telegramUserId: input.telegramUserId,
    });
    await writeAuditLog({
      actorId: input.administratorId,
      actorType: input.telegramUserId ? "telegram" : "user",
      action: input.decision,
      resourceType: "content_draft",
      resourceId: String(draft._id),
    });
    return revised;
  }

  const next = nextStatusForDecision(input.decision);
  if (next) {
    draft.status = next;
    if (next === "approved") {
      draft.approvedAt = new Date();
      if (input.administratorId) {
        draft.approvedBy = input.administratorId as unknown as typeof draft.approvedBy;
      }
    }
    await draft.save();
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
