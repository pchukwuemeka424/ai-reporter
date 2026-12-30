import { createHash, randomBytes } from "node:crypto";
import { getEnv } from "@/config/env";
import { connectDatabase } from "@/lib/database/connection";
import { platformsLabel, postPlatforms } from "@/lib/content/post-state";
import { composePostText, hashPostText } from "@/lib/content/post-text";
import { UserError } from "@/lib/errors";
import { Client } from "@/models/Client";
import { ContentDraft } from "@/models/ContentDraft";
import { SignOffLink } from "@/models/SignOffLink";
import { applyApprovalDecision } from "@/services/approvals/approval.service";
import { writeAuditLog } from "@/services/audit/audit.service";

const TTL_MS = 7 * 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createSignOffLink(input: { clientId: string; draftId: string; administratorId?: string }) {
  await connectDatabase();
  const draft = await ContentDraft.findOne({ _id: input.draftId, clientId: input.clientId });
  if (!draft) throw new UserError("Draft not found", 404);
  if (draft.status !== "pending_approval") {
    throw new UserError("Only a draft waiting for approval can be sent for client sign-off");
  }
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + TTL_MS);
  await SignOffLink.create({
    clientId: input.clientId,
    draftId: draft._id,
    tokenHash: hashToken(token),
    expiresAt,
    createdBy: input.administratorId,
  });
  await writeAuditLog({
    actorId: input.administratorId,
    actorType: "user",
    action: "create_signoff_link",
    resourceType: "content_draft",
    resourceId: String(draft._id),
  });
  return { url: `${getEnv().APP_URL}/signoff/${token}`, expiresAt };
}

async function loadLink(token: string) {
  await connectDatabase();
  if (!/^[a-f0-9]{64}$/.test(token)) throw new UserError("This sign-off link is invalid", 404);
  const link = await SignOffLink.findOne({ tokenHash: hashToken(token) });
  if (!link || link.expiresAt.getTime() < Date.now()) {
    throw new UserError("This sign-off link has expired", 404);
  }
  return link;
}

export async function readSignOff(token: string) {
  const link = await loadLink(token);
  const [draft, client] = await Promise.all([
    ContentDraft.findOne({ _id: link.draftId, clientId: link.clientId }).lean(),
    Client.findById(link.clientId).lean(),
  ]);
  if (!draft || !client) throw new UserError("This sign-off link has expired", 404);
  return {
    clientName: client.name,
    platform: platformsLabel(draft),
    platforms: postPlatforms(draft),
    scheduledDate: draft.scheduledDate,
    fullContent: draft.fullContent,
    status: draft.status,
    expiresAt: link.expiresAt,
    decidedAt: link.decidedAt,
    decision: link.decision,
    comment: link.comment,
  };
}

export async function submitSignOff(input: { token: string; decision: "approve" | "comment"; comment?: string }) {
  const link = await loadLink(input.token);
  if (link.decidedAt && link.decision === "approve") {
    throw new UserError("This draft has already been signed off");
  }
  const draft = await ContentDraft.findOne({ _id: link.draftId, clientId: link.clientId });
  if (!draft) throw new UserError("This sign-off link has expired", 404);

  if (input.decision === "comment") {
    const comment = input.comment?.trim();
    if (!comment) throw new UserError("Write a comment before sending it");
    draft.editorialNotes = [draft.editorialNotes, `Client comment: ${comment}`].filter(Boolean).join("\n");
    await draft.save();
    link.decision = "comment";
    link.comment = comment;
    link.decidedAt = new Date();
    await link.save();
    return { status: draft.status };
  }

  if (draft.status !== "pending_approval") {
    throw new UserError("This draft is no longer waiting for approval");
  }
  await applyApprovalDecision({
    draftId: String(draft._id),
    clientId: String(link.clientId),
    decision: "approve",
    source: "dashboard",
    expectedContentHash: hashPostText(composePostText(draft)),
    notes: input.comment?.trim() ? `Approved by the client through a sign-off link: ${input.comment.trim()}` : "Approved by the client through a sign-off link",
  });
  link.decision = "approve";
  link.comment = input.comment?.trim();
  link.decidedAt = new Date();
  await link.save();
  return { status: "approved" };
}
