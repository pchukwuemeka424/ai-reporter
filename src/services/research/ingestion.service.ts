import { connectDatabase } from "@/lib/database/connection";
import { acquireLock, releaseLock } from "@/lib/queue/locks";
import { logger } from "@/lib/logging/logger";
import { ingestConfiguredSources, type IntelligenceItem } from "@/lib/research/sources";
import { IngestionRun } from "@/models/IngestionRun";
import { ResearchSource } from "@/models/ResearchSource";
import { POST_ONLY_SOURCE_KEYS, RETIRED_SOURCE_KEYS } from "@/config/defaults";
import { isCveHeadline, isDeskEvidence, isPostEvidence } from "@/lib/topics/scoring";
import type { SourceReliability } from "@/types";

const DAY_MS = 24 * 60 * 60 * 1000;
/** How far back a client run looks for stories already pulled. */
const LOOKBACK_DAYS = 4;

function utcDate(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Pulls every enabled feed once per UTC day for the whole agency. Later client
 * runs reuse that pull. A failed pull can be retried the same day.
 */
export async function ensureDailyIngestion(workflowRunId?: string, options: { force?: boolean } = {}): Promise<void> {
  await connectDatabase();
  const date = utcDate();
  const existing = await IngestionRun.findOne({ date }).lean();
  if (existing?.status === "completed" && !options.force) return;

  const token = await acquireLock(`ingest:${date}`, 20 * 60 * 1000);
  if (!token) {
    // Another worker is pulling. Wait briefly, then let the caller read whatever is stored.
    for (let i = 0; i < 30; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const run = await IngestionRun.findOne({ date }).lean();
      if (run?.status === "completed") return;
      if (run?.status === "failed") break;
    }
    return;
  }

  try {
    const again = await IngestionRun.findOne({ date }).lean();
    if (again?.status === "completed" && !options.force) return;
    await IngestionRun.updateOne(
      { date },
      { $set: { status: "running", startedAt: new Date(), error: null } },
      { upsert: true },
    );
    const items = await ingestConfiguredSources(workflowRunId);
    await IngestionRun.updateOne(
      { date },
      { $set: { status: "completed", itemCount: items.length, completedAt: new Date() } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Ingestion failed";
    logger.error({ err: error }, "Shared research ingestion failed");
    await IngestionRun.updateOne({ date }, { $set: { status: "failed", error: message, completedAt: new Date() } });
    throw error;
  } finally {
    await releaseLock(`ingest:${date}`, token);
  }
}

/**
 * Stories stored by the shared pull, newest first. The default "desk" scope is
 * the newsletter's selection; "posts" is the broader one used for daily posts.
 */
export async function loadRecentIntelligence(lookbackDays = LOOKBACK_DAYS, scope: "desk" | "posts" = "desk"): Promise<IntelligenceItem[]> {
  await connectDatabase();
  const since = new Date(Date.now() - lookbackDays * DAY_MS);
  const sources = await ResearchSource.find({
    lastSeenAt: { $gte: since },
    extractedContent: { $exists: true, $ne: "" },
    ...(scope === "desk" ? { sourceKey: { $nin: POST_ONLY_SOURCE_KEYS } } : {}),
  })
    .sort({ lastSeenAt: -1 })
    .limit(lookbackDays > LOOKBACK_DAYS ? 1500 : 400)
    .lean();

  return sources
    .filter((source) => !RETIRED_SOURCE_KEYS.includes(source.sourceKey ?? ""))
    .filter((source) =>
      scope === "posts"
        ? isPostEvidence(source.title, source.extractedContent ?? "")
        : !isCveHeadline(source.title, source.extractedContent ?? "") && isDeskEvidence(source.title, source.extractedContent ?? ""),
    )
    .map((source) => ({
    title: source.title,
    url: source.url,
    publisher: source.publisher,
    summary: source.extractedContent ?? "",
    publishedAt: source.publishedAt ?? undefined,
    reliability: (source.reliability ?? "unverified") as SourceReliability,
    sourceKey: source.sourceKey ?? "",
    cveIds: source.cveIds ?? [],
    retrieved: true,
    sourceId: String(source._id),
  }));
}
