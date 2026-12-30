import { formatInTimeZone } from "date-fns-tz";
import mongoose from "mongoose";
import {
  DEFAULT_AUDIENCE,
  DEFAULT_BRAND_VOICE,
  DEFAULT_REGION,
  DEFAULT_TECHNICAL_DEPTH,
  LEGACY_AUDIENCES,
  LEGACY_BRAND_VOICES,
} from "@/config/defaults";
import { ALL_PLATFORMS, dailyKeyFor, statesFor } from "@/lib/content/post-state";
import { fingerprintPostText } from "@/lib/content/post-text";
import { connectDatabase } from "@/lib/database/connection";
import { UserError } from "@/lib/errors";
import { logger } from "@/lib/logging/logger";
import { Client } from "@/models/Client";
import { ContentApproval } from "@/models/ContentApproval";
import { ContentDraft } from "@/models/ContentDraft";
import { Publication } from "@/models/Publication";
import { ScheduledJob } from "@/models/ScheduledJob";
import { SystemSettings } from "@/models/SystemSettings";
import { Topic } from "@/models/Topic";
import { writeAuditLog } from "@/services/audit/audit.service";

export const DAILY_POSTS_MIGRATION = "daily-posts-v1";
export const MIGRATION_REQUIRED_MESSAGE =
  "Post generation is paused until existing drafts are migrated. Preview with `npm run migrate:daily-posts`, then apply with `npm run migrate:daily-posts -- --apply`.";

/** Records that only exist for one draft. Audit logs are kept. */
const DEPENDENTS: Array<[collection: string, field: string]> = [
  ["content_approvals", "contentId"],
  ["editorial_feedback", "draftId"],
  ["telegram_nonces", "draftId"],
  ["sign_off_links", "draftId"],
  ["publications", "draftId"],
  ["content_analytics", "draftId"],
];

const LEGACY_FILTER = { dailyKey: { $exists: false }, deletedAt: null };

interface LegacyDraft {
  _id: mongoose.Types.ObjectId;
  clientId: mongoose.Types.ObjectId;
  topicId: mongoose.Types.ObjectId;
  platform?: string;
  title?: string;
  fullContent?: string;
  status: string;
  dailyKey?: string;
  contentFingerprint?: string;
  qualityScores?: { total?: number };
  createdAt?: Date;
  publishedAt?: Date;
}

export interface MigrationEntry {
  id: string;
  clientId: string;
  date: string;
  title: string;
  platform: string;
  status: string;
  score: number;
}

export interface MigrationPlan {
  keep: MigrationEntry[];
  remove: MigrationEntry[];
  dependents: Record<string, number>;
}

function db() {
  const database = mongoose.connection.db;
  if (!database) throw new Error("Database is not connected");
  return database;
}

function rank(status: string): number {
  if (status === "published" || status === "manually_published") return 5;
  if (status === "approved") return 4;
  if (status === "pending_approval") return 3;
  if (status === "rejected") return 2;
  return 1;
}

function preference(a: LegacyDraft, b: LegacyDraft): number {
  return (
    Number(Boolean(b.dailyKey)) - Number(Boolean(a.dailyKey)) ||
    rank(b.status) - rank(a.status) ||
    (b.qualityScores?.total ?? 0) - (a.qualityScores?.total ?? 0) ||
    (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0) ||
    String(b._id).localeCompare(String(a._id))
  );
}

async function analyse() {
  await connectDatabase();
  const drafts = (await db()
    .collection("content_drafts")
    .find({ deletedAt: null }, { projection: { embedding: 0 } })
    .toArray()) as unknown as LegacyDraft[];
  const clients = await Client.find().select("timezone platforms").lean();
  const byClient = new Map(clients.map((client) => [String(client._id), client]));
  const dateOf = (draft: LegacyDraft) => {
    if (draft.dailyKey) return draft.dailyKey.slice(-10);
    const timezone = byClient.get(String(draft.clientId))?.timezone || "Europe/London";
    return formatInTimeZone(draft.publishedAt ?? draft.createdAt ?? draft._id.getTimestamp(), timezone, "yyyy-MM-dd");
  };

  const keys = new Set<string>();
  const prints = new Set<string>();
  const keep: LegacyDraft[] = [];
  const remove: LegacyDraft[] = [];
  for (const draft of [...drafts].sort(preference)) {
    const key = dailyKeyFor(draft.clientId, dateOf(draft));
    const print = `${draft.clientId}:${draft.contentFingerprint ?? fingerprintPostText(draft.fullContent ?? "")}`;
    if (!draft.dailyKey && (keys.has(key) || prints.has(print) || !draft.fullContent?.trim())) {
      remove.push(draft);
      continue;
    }
    keys.add(key);
    prints.add(print);
    if (!draft.dailyKey) keep.push(draft);
  }
  return { keep, remove, dateOf, byClient };
}

export async function planDailyPostsMigration(): Promise<MigrationPlan> {
  const { keep, remove, dateOf } = await analyse();
  const entry = (draft: LegacyDraft): MigrationEntry => ({
    id: String(draft._id),
    clientId: String(draft.clientId),
    date: dateOf(draft),
    title: (draft.title || draft.fullContent || "").replace(/\s+/g, " ").trim().slice(0, 80),
    platform: draft.platform ?? "",
    status: draft.status,
    score: draft.qualityScores?.total ?? 0,
  });
  const sorted = (list: LegacyDraft[]) => list.map(entry).sort((a, b) => a.date.localeCompare(b.date));
  const ids = remove.map((draft) => draft._id);
  const dependents: Record<string, number> = {};
  for (const [collection, field] of DEPENDENTS) {
    dependents[collection] = ids.length ? await db().collection(collection).countDocuments({ [field]: { $in: ids } }) : 0;
  }
  return { keep: sorted(keep), remove: sorted(remove), dependents };
}

/** Applies the migration. Safe to run again: records that already have a daily key are left alone. */
export async function applyDailyPostsMigration(): Promise<MigrationPlan> {
  const plan = await planDailyPostsMigration();
  const { keep, remove, dateOf, byClient } = await analyse();
  const drafts = db().collection("content_drafts");

  const ids = remove.map((draft) => draft._id);
  if (ids.length) {
    for (const [collection, field] of DEPENDENTS) {
      await db().collection(collection).deleteMany({ [field]: { $in: ids } });
    }
    await drafts.deleteMany({ _id: { $in: ids } });
  }

  for (const draft of keep) {
    const date = dateOf(draft);
    // A superseded or interrupted legacy version has nothing left to replace it.
    const status = ["revision_requested", "regenerating"].includes(draft.status) ? "pending_approval" : draft.status;
    const states = statesFor(status);
    const publications = await Publication.find({ draftId: draft._id }).lean();
    const published = states.publishingStatus === "published";
    const clientPlatforms = byClient.get(String(draft.clientId))?.platforms;
    const platforms = published
      ? [draft.platform ?? publications[0]?.platform ?? "linkedin"]
      : clientPlatforms?.length
        ? [...clientPlatforms]
        : [...ALL_PLATFORMS];
    const set: Record<string, unknown> = {
      status,
      ...states,
      scheduledDate: date,
      dailyKey: dailyKeyFor(draft.clientId, date),
      contentFingerprint: fingerprintPostText(draft.fullContent ?? ""),
      platforms,
      editorialVersion: 1,
    };
    if (!published && states.approvalStatus === "approved") {
      if (publications.some((item) => item.status === "scheduled" || item.status === "publishing")) set.publishingStatus = "scheduled";
      else if (publications.some((item) => item.status === "failed" || item.status === "needs_attention")) set.publishingStatus = "failed";
    }
    if (states.approvalStatus === "approved") {
      const approval = await ContentApproval.findOne({ contentId: draft._id, decision: "approve" }).sort({ timestamp: -1 }).lean();
      if (approval) set.approvalSource = approval.telegramUserId ? "telegram" : "dashboard";
    }
    await drafts.updateOne({ _id: draft._id }, { $set: set });
  }

  const applied = await SystemSettings.exists({ key: "default", appliedRollouts: DAILY_POSTS_MIGRATION });
  if (!applied) {
    await Topic.updateMany({ country: { $exists: true } }, { $unset: { country: "" } });
    await Topic.updateMany({ "metadata.scheduledOnCalendar": { $exists: true } }, { $unset: { "metadata.scheduledOnCalendar": "" } });
    await Client.updateMany({}, { $set: { regionalRelevance: DEFAULT_REGION, dailyTopicCount: 1 } });
    await Client.updateMany(
      { $or: [{ brandVoice: { $in: ["", ...LEGACY_BRAND_VOICES] } }, { brandVoice: null }] },
      { $set: { brandVoice: DEFAULT_BRAND_VOICE } },
    );
    await Client.updateMany(
      { $or: [{ audience: { $in: ["", ...LEGACY_AUDIENCES] } }, { audience: null }] },
      { $set: { audience: DEFAULT_AUDIENCE } },
    );
    await Client.updateMany({ technicalDepth: { $in: ["accessible", null] } }, { $set: { technicalDepth: DEFAULT_TECHNICAL_DEPTH } });
    await SystemSettings.updateOne(
      { key: "default" },
      { $set: { regionalRelevance: DEFAULT_REGION, dailyTopicCount: 1 } },
    );
    await SystemSettings.updateOne({ key: "default", writingTone: { $in: LEGACY_BRAND_VOICES } }, { $set: { writingTone: DEFAULT_BRAND_VOICE } });
    await SystemSettings.updateOne({ key: "default", audience: { $in: LEGACY_AUDIENCES } }, { $set: { audience: DEFAULT_AUDIENCE } });
    await SystemSettings.updateOne({ key: "default", technicalDepth: "accessible" }, { $set: { technicalDepth: DEFAULT_TECHNICAL_DEPTH } });
    // Jobs queued under the old rules must not run.
    await ScheduledJob.updateMany(
      { status: { $in: ["queued", "running", "failed"] }, jobType: { $in: ["daily-content", "manual-rerun", "manual-topic"] } },
      { $set: { status: "dead_letter", error: "Closed by the daily posts migration", completedAt: new Date() } },
    );
  }

  await Promise.all([ContentDraft.syncIndexes(), Publication.syncIndexes(), ScheduledJob.createIndexes()]);
  await SystemSettings.updateOne({ key: "default" }, { $addToSet: { appliedRollouts: DAILY_POSTS_MIGRATION } });

  if (plan.keep.length || plan.remove.length) {
    await writeAuditLog({
      action: "content.daily_migration",
      resourceType: "ContentDraft",
      details: { kept: plan.keep.map((item) => item.id), removed: plan.remove.map((item) => item.id), dependents: plan.dependents },
    });
  }
  return plan;
}

async function isPending(): Promise<boolean> {
  await connectDatabase();
  if (!(await SystemSettings.exists({ key: "default", appliedRollouts: DAILY_POSTS_MIGRATION }))) return true;
  return Boolean(await db().collection("content_drafts").findOne(LEGACY_FILTER, { projection: { _id: 1 } }));
}

/** Migrates on its own when nothing would be deleted. Returns false while a person still has to approve deletions. */
export async function autoMigrateDailyPosts(): Promise<boolean> {
  if (!(await isPending())) return true;
  const { remove } = await analyse();
  if (remove.length) return false;
  try {
    await applyDailyPostsMigration();
    return true;
  } catch (error) {
    logger.error({ err: error }, "Daily posts migration failed");
    return false;
  }
}

export async function assertDailyPostsMigrated(): Promise<void> {
  if (!(await autoMigrateDailyPosts())) throw new UserError(MIGRATION_REQUIRED_MESSAGE, 409);
}
