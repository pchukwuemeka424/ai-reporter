import { connectDatabase } from "@/lib/database/connection";
import { UserError } from "@/lib/errors";
import { composePostText, hashPostText } from "@/lib/content/post-text";
import { decryptSecret } from "@/lib/security/encryption";
import { publishToNetwork } from "@/lib/publishing/adapters";
import { nextPostingSlot } from "@/lib/publishing/slots";
import { PublishRejectedError, PublishUnclearError } from "@/lib/publishing/types";
import { logger } from "@/lib/logging/logger";
import { Client } from "@/models/Client";
import { ContentDraft } from "@/models/ContentDraft";
import { Publication } from "@/models/Publication";
import { SocialAccount } from "@/models/SocialAccount";
import { Topic } from "@/models/Topic";
import { getSettings } from "@/services/settings/settings.service";
import { writeAuditLog } from "@/services/audit/audit.service";

const LATE_MS = 6 * 60 * 60 * 1000;
const STUCK_MS = 10 * 60 * 1000;

export async function scheduleApprovedDraft(draftId: string, clientId: string): Promise<void> {
  await connectDatabase();
  const draft = await ContentDraft.findOne({ _id: draftId, clientId });
  if (!draft || draft.status !== "approved" || !draft.approvedContentHash) return;
  const existing = await Publication.findOne({ draftId: draft._id });
  if (existing && existing.status !== "cancelled") return;

  const [client, account] = await Promise.all([
    Client.findById(clientId),
    SocialAccount.findOne({ clientId, platform: draft.platform }),
  ]);
  if (!client || !account) return;

  const taken = (
    await Publication.find({
      clientId,
      platform: draft.platform,
      status: { $in: ["scheduled", "publishing"] },
    })
      .select("scheduledFor")
      .lean()
  ).map((item) => item.scheduledFor);

  const slot = nextPostingSlot(client.postingSlots ?? [], draft.platform, client.timezone, taken);
  if (!slot) return;

  if (existing) {
    existing.status = "scheduled";
    existing.scheduledFor = slot;
    existing.method = "api";
    existing.contentHash = draft.approvedContentHash;
    existing.error = undefined;
    existing.claimedAt = undefined;
    existing.externalPostId = undefined;
    existing.externalUrl = undefined;
    existing.publishedAt = undefined;
    await existing.save();
    return;
  }

  await Publication.create({
    clientId,
    draftId: draft._id,
    platform: draft.platform,
    scheduledFor: slot,
    status: "scheduled",
    method: "api",
    contentHash: draft.approvedContentHash,
  });
}

export async function cancelPublicationForDraft(draftId: string): Promise<void> {
  await Publication.updateOne(
    { draftId, status: { $in: ["scheduled", "failed", "needs_attention"] } },
    { $set: { status: "cancelled" } },
  );
}

async function flag(publicationId: unknown, status: "failed" | "needs_attention", error: string) {
  await Publication.updateOne({ _id: publicationId }, { $set: { status, error } });
}

/** Posts one due publication. Never retries an unclear result. */
export async function publishDuePublication(publicationId: string): Promise<void> {
  await connectDatabase();
  const claimed = await Publication.findOneAndUpdate(
    { _id: publicationId, status: "scheduled" },
    { $set: { status: "publishing", claimedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!claimed) return;

  const settings = await getSettings();
  const client = await Client.findById(claimed.clientId);
  const draft = await ContentDraft.findOne({ _id: claimed.draftId, clientId: claimed.clientId });
  const account = await SocialAccount.findOne({ clientId: claimed.clientId, platform: claimed.platform });

  const automation = settings.automation as { enabled?: boolean } | undefined;
  if (settings.publishingPaused || client?.publishingPaused || automation?.enabled === false) {
    claimed.status = "scheduled";
    claimed.claimedAt = undefined;
    await claimed.save();
    return;
  }

  const text = draft ? composePostText(draft) : "";
  const hash = text ? hashPostText(text) : "";
  const blocked =
    !client?.active ||
    !draft ||
    draft.status !== "approved" ||
    !draft.approvedContentHash ||
    draft.approvedContentHash !== claimed.contentHash ||
    hash !== claimed.contentHash ||
    !account;

  if (blocked || !draft || !account) {
    await flag(
      claimed._id,
      "needs_attention",
      "The draft, client or connected account changed after it was scheduled",
    );
    return;
  }

  if (Date.now() - claimed.scheduledFor.getTime() > LATE_MS) {
    await flag(claimed._id, "needs_attention", "This post is more than six hours late and was not sent");
    return;
  }

  try {
    const result = await publishToNetwork({
      platform: claimed.platform,
      pageId: account.pageId,
      accessToken: decryptSecret(account.encryptedAccessToken),
      text,
    });
    claimed.status = "published";
    claimed.externalPostId = result.externalPostId;
    claimed.externalUrl = result.externalUrl;
    claimed.publishedAt = new Date();
    claimed.error = undefined;
    await claimed.save();
    draft.status = "published";
    draft.publishedAt = claimed.publishedAt;
    draft.publishedPlatform = draft.platform;
    await draft.save();
    await Topic.updateOne({ _id: draft.topicId, clientId: claimed.clientId }, { $set: { status: "published", lastPublishedAt: new Date() } });
    const { recordLiveEvent } = await import("@/lib/live/events");
    await recordLiveEvent({
      clientId: String(draft.clientId),
      workflowRunId: draft.workflowRunId ? String(draft.workflowRunId) : undefined,
      from: "telegram",
      to: "publishing",
      platform: draft.platform,
      topic: draft.title ?? undefined,
      status: "completed",
      summary: `Published approved post to ${draft.platform}: ${draft.title || "Post"}`,
    });
    await writeAuditLog({
      actorType: "system",
      action: "publish",
      resourceType: "publication",
      resourceId: String(claimed._id),
      details: { platform: claimed.platform, externalPostId: result.externalPostId },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Publishing failed";
    logger.error({ err: error, publicationId }, "Publish attempt finished without a confirmed post");
    if (error instanceof PublishRejectedError) {
      await flag(claimed._id, "failed", message);
      return;
    }
    await flag(claimed._id, "needs_attention", error instanceof PublishUnclearError ? message : `Unclear result: ${message}`);
  }
}

export async function findDuePublications(now = new Date()) {
  await connectDatabase();
  return Publication.find({ status: "scheduled", scheduledFor: { $lte: now } }).select("_id").lean();
}

export async function sweepStuckPublications(now = new Date()) {
  await connectDatabase();
  await Publication.updateMany(
    { status: "publishing", claimedAt: { $lte: new Date(now.getTime() - STUCK_MS) } },
    { $set: { status: "needs_attention", error: "Publishing stopped before the network confirmed the post" } },
  );
}

export async function reschedulePublication(input: { clientId: string; publicationId: string; scheduledFor: Date }) {
  await connectDatabase();
  if (input.scheduledFor.getTime() < Date.now() + 60_000) {
    throw new UserError("Choose a time at least one minute from now");
  }
  const publication = await Publication.findOne({
    _id: input.publicationId,
    clientId: input.clientId,
    status: "scheduled",
  });
  if (!publication) throw new UserError("Only a scheduled post can be moved", 404);
  publication.scheduledFor = input.scheduledFor;
  await publication.save();
  return publication;
}

export async function resolvePublication(input: {
  clientId: string;
  publicationId: string;
  outcome: "posted" | "not_posted";
  administratorId?: string;
}) {
  await connectDatabase();
  const publication = await Publication.findOne({ _id: input.publicationId, clientId: input.clientId });
  if (!publication) throw new UserError("Publication not found", 404);
  if (publication.status !== "needs_attention" && publication.status !== "failed") {
    throw new UserError("Only a post that needs attention can be resolved");
  }
  if (input.outcome === "posted") {
    publication.status = "published";
    publication.publishedAt = new Date();
    publication.method = publication.method ?? "api";
    await publication.save();
    await ContentDraft.updateOne(
      { _id: publication.draftId, clientId: input.clientId },
      { $set: { status: "published", publishedAt: publication.publishedAt, publishedPlatform: publication.platform } },
    );
  } else {
    publication.status = "cancelled";
    publication.error = "Marked as not posted. It will be scheduled again if the approved text is unchanged.";
    await publication.save();
    await scheduleApprovedDraft(String(publication.draftId), input.clientId);
  }
  await writeAuditLog({
    actorId: input.administratorId,
    actorType: "user",
    action: "resolve_publication",
    resourceType: "publication",
    resourceId: String(publication._id),
    details: { outcome: input.outcome },
  });
  return publication;
}
