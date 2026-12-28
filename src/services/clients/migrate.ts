import mongoose from "mongoose";
import { CONTENT_PILLARS } from "@/config/defaults";
import { connectDatabase } from "@/lib/database/connection";
import { slugify } from "@/lib/utils";
import { Client } from "@/models/Client";
import { SystemSettings } from "@/models/SystemSettings";

const SCOPED = [
  "topics",
  "content_drafts",
  "content_approvals",
  "scheduled_jobs",
  "workflow_runs",
  "agent_runs",
  "content_analytics",
  "editorial_feedback",
  "knowledge_documents",
  "research_documents",
];

async function dropIndex(collection: string, name: string) {
  const db = mongoose.connection.db;
  if (!db) return;
  const indexes = await db.collection(collection).indexes().catch(() => []);
  if (indexes.some((index) => index.name === name)) {
    await db.collection(collection).dropIndex(name);
  }
}

/**
 * Creates the first client from the old single-brand settings and stamps every
 * existing record with that client. Safe to run more than once.
 */
export async function migrateToClients(): Promise<{ clientId: string; created: boolean; updated: number }> {
  await connectDatabase();
  const settings = await SystemSettings.findOne({ key: "default" }).lean();
  let client = await Client.findOne().sort({ createdAt: 1 });
  let created = false;
  if (!client) {
    const name = "AI Risk Desk";
    client = await Client.create({
      name,
      slug: slugify(name),
      timezone: settings?.timezone,
      brandVoice: settings?.writingTone,
      audience: settings?.audience,
      technicalDepth: ["accessible", "balanced", "technical"].includes(settings?.technicalDepth ?? "")
        ? settings?.technicalDepth
        : "accessible",
      postLength: ["short", "medium", "long"].includes(settings?.postLength ?? "") ? settings?.postLength : "medium",
      regionalRelevance: settings?.regionalRelevance,
      hashtags: settings?.hashtagPreferences,
      dailyTopicCount: settings?.dailyTopicCount,
      topicRepeatDays: settings?.topicRepeatDays,
      qualityMinimumScore: settings?.qualityMinimumScore,
      generationHour: settings?.dailyHour ?? 6,
      generationMinute: settings?.dailyMinute ?? 0,
      pillarKeys: CONTENT_PILLARS.map((pillar) => pillar.key),
      platforms: ["facebook", "linkedin"],
    });
    created = true;
  }

  await dropIndex("topics", "slug_1");
  await dropIndex("knowledge_documents", "contentHash_1");

  const db = mongoose.connection.db;
  if (!db) throw new Error("Database is not connected");
  let updated = 0;
  for (const name of SCOPED) {
    const result = await db.collection(name).updateMany(
      { $or: [{ clientId: { $exists: false } }, { clientId: null }] },
      { $set: { clientId: client._id } },
    );
    updated += result.modifiedCount;
  }
  await Promise.all(
    ["Topic", "KnowledgeDocument", "ResearchDocument", "ContentDraft", "Client"].map((name) =>
      mongoose.models[name]?.syncIndexes(),
    ),
  );
  return { clientId: String(client._id), created, updated };
}
