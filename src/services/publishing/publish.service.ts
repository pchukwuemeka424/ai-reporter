import { formatInTimeZone } from "date-fns-tz";
import { connectDatabase } from "@/lib/database/connection";
import { UserError } from "@/lib/errors";
import { notImproving, notPublishing, postPlatforms } from "@/lib/content/post-state";
import { composePostText, hashPostText } from "@/lib/content/post-text";
import { decryptSecret } from "@/lib/security/encryption";
import { publishToNetwork } from "@/lib/publishing/adapters";
import { publishTimeOn } from "@/lib/publishing/slots";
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
const PUBLISHABLE = ["approved", "published", "manually_published"];
export const PAST_DATE_MESSAGE = "This post's date has passed. Move it to a new date to publish it.";

/** Derives the post's publishing state from its per-platform publications. */
export async function syncPublishingState(draftId: unknown): Promise<void> {
  const publications = await Publication.find({ draftId }).lean();
  if (!publications.length) return;
  const draft = await ContentDraft.findById(draftId).select("status topicId clientId publishedAt").lean();
  if (!draft) return;
  const published = publications.filter((item) => item.status === "published");
  const failed = publications.filter((item) => item.status === "failed" || item.status === "needs_attention");
  const waiting = publications.some((item) => item.status === "scheduled" || item.status === "publishing");
  const error = failed.map((item) => `${item.platform === "linkedin" ? "LinkedIn" : "Facebook"}: ${item.error || "Publishing failed"}`).join(" | ");

  const set: Record<string, unknown> = {};
  if (published.length) {
    const allManual = published.every((item) => item.method === "manual");
    set.status = allManual ? "manually_published" : "published";
    set.publishingStatus = "published";
    set.publishedAt = draft.publishedAt ?? published[0].publishedAt ?? new Date();
    set.publishedPlatform = published.map((item) => item.platform).join(",");
    await Topic.updateOne(
      { _id: draft.topicId, clientId: draft.clientId },
      { $set: { status: "published", lastPublishedAt: set.publishedAt } },
    );
  } else {
    set.publishingStatus = failed.length ? "failed" : waiting ? "scheduled" : "cancelled";
  }
  if (error) set.error = error;
  await ContentDraft.updateOne(
    { _id: draftId },
    { $set: set, ...(error ? {} : { $unset: { error: "" } }) },
  );
}

export async function scheduleApprovedDraft(draftId: string, clientId: string): Promise<void> {
  await connectDatabase();
  const draft = await ContentDraft.findOne({ _id: draftId, clientId });
  if (!draft || !PUBLISHABLE.includes(draft.status) || !draft.approvedContentHash) return;

  const platforms = postPlatforms(draft);
  const [client, accounts, existing] = await Promise.all([
    Client.findById(clientId),
    SocialAccount.find({ clientId, platform: { $in: platforms } }).select("platform").lean(),
    Publication.find({ draftId: draft._id }).lean(),
  ]);
  if (!client) return;
  const timezone = client.timezone || "Europe/London";
  const date: string = draft.scheduledDate || formatInTimeZone(new Date(), timezone, "yyyy-MM-dd");
  if (date < formatInTimeZone(new Date(), timezone, "yyyy-MM-dd")) {
    if (draft.status === "approved") {
      await ContentDraft.updateOne(
        { _id: draft._id, status: "approved" },
        { $set: { error: PAST_DATE_MESSAGE }, $unset: { publishingStatus: "" } },
      );
    }
    return;
  }

  for (const platform of platforms) {
    if (!accounts.some((account) => account.platform === platform)) continue;
    const current = existing.find((item) => item.platform === platform);
    if (current && current.status !== "cancelled") continue;
    const slot = publishTimeOn(date, client.postingSlots ?? [], platform, timezone);
    if (!slot) continue;
    const fields = { status: "scheduled", scheduledFor: slot, method: "api", contentHash: draft.approvedContentHash };
    try {
      if (current) {
        await Publication.updateOne(
          { _id: current._id, status: "cancelled" },
          { $set: fields, $unset: { error: "", claimedAt: "", externalPostId: "", externalUrl: "", publishedAt: "" } },
        );
      } else {
        await Publication.create({ clientId, draftId: draft._id, platform, ...fields });
      }
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }

  // The post may have been deleted or edited while these were being created.
  const still = await ContentDraft.exists({
    _id: draft._id,
    status: { $in: PUBLISHABLE },
    approvedContentHash: draft.approvedContentHash,
  });
  if (!still) {
    await Publication.updateMany(
      { draftId: draft._id, status: "scheduled", contentHash: draft.approvedContentHash },
      { $set: { status: "cancelled" } },
    );
    return;
  }
  await ContentDraft.updateOne({ _id: draft._id, error: PAST_DATE_MESSAGE }, { $unset: { error: "" } });
  await syncPublishingState(draft._id);
}

export async function cancelPublicationForDraft(draftId: string): Promise<void> {
  const result = await Publication.updateMany(
    { draftId, status: { $in: ["scheduled", "failed", "needs_attention"] } },
    { $set: { status: "cancelled" } },
  );
  if (result.modifiedCount) {
    await ContentDraft.updateOne(
      { _id: draftId, publishingStatus: { $ne: "published" } },
      { $set: { publishingStatus: "cancelled" } },
    );
  }
}

async function flag(publication: { _id: unknown; draftId: unknown }, status: "failed" | "needs_attention", error: string) {
  await Publication.updateOne({ _id: publication._id }, { $set: { status, error } });
  await syncPublishingState(publication.draftId);
}

async function release(publicationId: unknown) {
  await Publication.updateOne({ _id: publicationId, status: "publishing" }, { $set: { status: "scheduled" }, $unset: { claimedAt: "" } });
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
  const account = await SocialAccount.findOne({ clientId: claimed.clientId, platform: claimed.platform });

  const automation = settings.automation as { enabled?: boolean } | undefined;
  if (settings.publishingPaused || client?.publishingPaused || automation?.enabled === false) {
    await release(claimed._id);
    return;
  }

  // Claiming the post itself keeps deletion, edits and moves out while it is being sent.
  const lockUntil = new Date(Date.now() + STUCK_MS);
  const draft = await ContentDraft.findOneAndUpdate(
    {
      _id: claimed.draftId,
      clientId: claimed.clientId,
      deletedAt: null,
      status: { $in: PUBLISHABLE },
      approvedContentHash: claimed.contentHash,
      ...notPublishing(),
      ...notImproving(),
    },
    { $set: { publishLockUntil: lockUntil } },
    { returnDocument: "after", timestamps: false },
  );

  if (!draft) {
    const current = await ContentDraft.findOne({ _id: claimed.draftId, clientId: claimed.clientId }).lean();
    if (!current) {
      await Publication.updateOne(
        { _id: claimed._id },
        { $set: { status: "cancelled", error: "The post was deleted" } },
      );
      return;
    }
    if (PUBLISHABLE.includes(current.status) && current.approvedContentHash === claimed.contentHash) {
      await release(claimed._id);
      return;
    }
    await flag(claimed, "needs_attention", "The draft, client or connected account changed after it was scheduled");
    return;
  }

  try {
    const text = composePostText(draft);
    if (!client?.active || !account || hashPostText(text) !== claimed.contentHash) {
      await flag(claimed, "needs_attention", "The draft, client or connected account changed after it was scheduled");
      return;
    }
    if (Date.now() - claimed.scheduledFor.getTime() > LATE_MS) {
      await flag(claimed, "needs_attention", "This post is more than six hours late and was not sent");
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
      await syncPublishingState(draft._id);
      const { recordLiveEvent } = await import("@/lib/live/events");
      await recordLiveEvent({
        clientId: String(draft.clientId),
        workflowRunId: draft.workflowRunId ? String(draft.workflowRunId) : undefined,
        from: "telegram",
        to: "publishing",
        platform: claimed.platform,
        topic: draft.title ?? undefined,
        status: "completed",
        summary: `Published approved post to ${claimed.platform}: ${draft.title || "Post"}`,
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
      if (claimed.status === "published") return;
      if (error instanceof PublishRejectedError) {
        await flag(claimed, "failed", message);
        return;
      }
      await flag(claimed, "needs_attention", error instanceof PublishUnclearError ? message : `Unclear result: ${message}`);
    }
  } finally {
    await ContentDraft.updateOne(
      { _id: draft._id, publishLockUntil: lockUntil },
      { $unset: { publishLockUntil: "" } },
      { timestamps: false },
    );
  }
}

export async function findDuePublications(now = new Date()) {
  await connectDatabase();
  return Publication.find({ status: "scheduled", scheduledFor: { $lte: now } }).select("_id").lean();
}

export async function sweepStuckPublications(now = new Date()) {
  await connectDatabase();
  const stuck = await Publication.find({ status: "publishing", claimedAt: { $lte: new Date(now.getTime() - STUCK_MS) } })
    .select("_id draftId")
    .lean();
  for (const item of stuck) {
    await flag(item, "needs_attention", "Publishing stopped before the network confirmed the post");
  }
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
  const [draft, client] = await Promise.all([
    ContentDraft.findOne({ _id: publication.draftId, clientId: input.clientId }).select("scheduledDate").lean(),
    Client.findById(input.clientId).select("timezone").lean(),
  ]);
  if (!draft) throw new UserError("Only a scheduled post can be moved", 404);
  const day = formatInTimeZone(input.scheduledFor, client?.timezone || "Europe/London", "yyyy-MM-dd");
  if (draft.scheduledDate && day !== draft.scheduledDate) {
    throw new UserError(`Choose a time on ${draft.scheduledDate}, or move the post to another date in the calendar`);
  }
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
  } else {
    publication.status = "cancelled";
    publication.error = "Marked as not posted. It will be scheduled again if the approved text is unchanged.";
    await publication.save();
    await scheduleApprovedDraft(String(publication.draftId), input.clientId);
  }
  await syncPublishingState(publication.draftId);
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
