import mongoose from "mongoose";
import { runQualityAgent } from "@/agents/quality/agent";
import { loadClientProfile, owned } from "@/lib/clients/scope";
import { profileForTopic } from "@/lib/clients/profile";
import { MIN_WRITING_SCORE } from "@/lib/content/editorial";
import { canImprovePost, isImproving, type ImprovementState } from "@/lib/content/improvement";
import { connectDatabase } from "@/lib/database/connection";
import { UserError } from "@/lib/errors";
import { isCostLimitError } from "@/lib/llm/budget-error";
import { logger } from "@/lib/logging/logger";
import { ContentDraft } from "@/models/ContentDraft";
import { Topic } from "@/models/Topic";
import { postPlatforms } from "@/lib/content/post-state";
import { regionsIn } from "@/lib/content/regions";

const LOCK_MS = 10 * 60_000;
const EDIT_DELAY_MS = 30_000;
const RETRY_DELAY_MS = 60_000;
const MAX_ATTEMPTS = 3;
const CONCURRENCY = 3;

type Filter = Record<string, unknown>;

const contentFilter: Filter = {
  fullContent: { $type: "string", $ne: "" },
  status: { $ne: "generating" },
};

const missingScore: Filter = { "qualityScores.writingScore": { $not: { $type: "number" } } };
const needsScore: Filter = {
  $or: [missingScore, { "scoring.outdated": true }, { "scoring.requested": true }],
};

function unlocked(now = new Date()): Filter {
  return { $or: [{ "scoring.lockUntil": null }, { "scoring.lockUntil": { $lte: now } }] };
}

function eligible(options: { automatic?: boolean; requestedOnly?: boolean; clientId?: string }): Filter {
  const now = new Date();
  const and: Filter[] = [contentFilter, needsScore, unlocked(now)];
  if (options.clientId) and.push({ clientId: options.clientId });
  if (options.requestedOnly) {
    and.push({ "scoring.requested": true });
    and.push({
      $or: [
        { "scoring.retryAfter": null },
        { "scoring.retryAfter": { $lte: new Date() } },
      ],
    });
  }
  if (options.automatic) {
    and.push({
      $or: [
        {
          "scoring.requested": true,
          $or: [{ "scoring.retryAfter": null }, { "scoring.retryAfter": { $lte: now } }],
        },
        {
          $and: [
            { $or: [{ "scoring.attempts": null }, { "scoring.attempts": { $lt: MAX_ATTEMPTS } }] },
            { $or: [{ "scoring.retryAfter": null }, { "scoring.retryAfter": { $lte: now } }] },
            {
              $or: [
                { "scoring.outdated": { $ne: true } },
                { "scoring.editedAt": null },
                { "scoring.editedAt": { $lte: new Date(now.getTime() - EDIT_DELAY_MS) } },
              ],
            },
          ],
        },
      ],
    });
  }
  return { $and: and };
}

export type ScoringResult = "scored" | "skipped" | "failed";

export async function scoreDraft(clientId: string, draftId: string): Promise<ScoringResult> {
  await connectDatabase();
  const lockId = crypto.randomUUID();
  const draft = await ContentDraft.findOneAndUpdate(
    { $and: [eligible({ clientId }), { _id: draftId }] },
    { $set: { "scoring.lockId": lockId, "scoring.lockUntil": new Date(Date.now() + LOCK_MS) } },
    { returnDocument: "after", timestamps: false },
  ).lean();
  if (!draft) return "skipped";

  const locked = { _id: draft._id, clientId: draft.clientId, "scoring.lockId": lockId };
  const sameContent = {
    ...locked,
    fullContent: draft.fullContent,
    title: draft.title ?? null,
    workflowRunId: draft.workflowRunId ?? null,
  };
  const release = { "scoring.lockId": "", "scoring.lockUntil": "" };
  const renew = setInterval(() => {
    void ContentDraft.updateOne(
      locked,
      { $set: { "scoring.lockUntil": new Date(Date.now() + LOCK_MS) } },
      { timestamps: false },
    ).catch((error) => logger.error({ err: error }, "Could not renew post scoring lock"));
  }, 60_000);
  renew.unref?.();

  try {
    const topic = await Topic.findOne({ _id: draft.topicId, clientId: draft.clientId }).lean();
    const baseProfile = await loadClientProfile(clientId);
    const profile = topic ? profileForTopic(baseProfile, topic) : baseProfile;
    const plan = (topic?.metadata?.plan ?? {}) as { audience?: string };
    const references = (draft.sourceReferences ?? []) as Array<{ title?: string; url?: string; publisher?: string }>;

    const { notes, ...review } = await runQualityAgent({
      clientId,
      workflowRunId: String(draft.workflowRunId ?? draft._id),
      content: draft.fullContent,
      factCheckPassed: Boolean(draft.factCheckPassed),
      safetyPassed: Boolean(draft.safetyPassed),
      facts: topic?.confirmedFacts?.length ? topic.confirmedFacts : topic?.description ? [topic.description] : [],
      sources: references.map((item) => `${item.publisher || item.title || ""}: ${item.title || item.url || ""}`),
      profile,
      title: draft.title || topic?.title,
      audience: plan.audience,
      allowedRegions: draft.allowedRegions ?? regionsIn(profile.regionalRelevance),
      requireWritingScore: true,
    });
    const scores: Partial<typeof review> = { ...review };
    delete scores.editorialIssues;
    delete scores.duplicate;

    const saved = await ContentDraft.updateOne(
      sameContent,
      {
        $set: {
          qualityScores: scores,
          scoring: { scoredAt: new Date(), notes, outdated: false, requested: false, attempts: 0 },
        },
      },
      { timestamps: false },
    );
    if (saved.matchedCount === 0) {
      await ContentDraft.updateOne(locked, { $unset: release }, { timestamps: false });
      return "skipped";
    }
    return "scored";
  } catch (error) {
    if (isCostLimitError(error)) {
      // Keep the post pending without consuming a scoring attempt.
      const deferred = await ContentDraft.updateOne(
        sameContent,
        {
          $set: {
            "scoring.error": (error as Error).message,
            "scoring.retryAfter": new Date(Date.now() + 60_000),
          },
          $unset: release,
        },
        { timestamps: false },
      );
      if (deferred.matchedCount === 0) {
        await ContentDraft.updateOne(locked, { $unset: release }, { timestamps: false });
      }
      return "failed";
    }
    logger.error({ err: error, draftId }, "Post scoring failed");
    const attempts = (draft.scoring?.attempts ?? 0) + 1;
    const failed = await ContentDraft.updateOne(
      sameContent,
      {
        $set: {
          "scoring.error": "Scoring failed. Try scoring this post again.",
          "scoring.attempts": attempts,
          "scoring.requested": false,
          "scoring.retryAfter": new Date(Date.now() + RETRY_DELAY_MS * attempts),
        },
        $unset: release,
      },
      { timestamps: false },
    );
    if (failed.matchedCount === 0) {
      await ContentDraft.updateOne(locked, { $unset: release }, { timestamps: false });
    }
    return "failed";
  } finally {
    clearInterval(renew);
  }
}

export async function requestScoring(
  clientId: string,
  input: { mode: "unscored" | "all" | "single"; draftId?: string },
) {
  await connectDatabase();
  const and: Filter[] = [{ clientId }, contentFilter, unlocked()];
  if (input.mode === "single") {
    if (!input.draftId || !mongoose.isValidObjectId(input.draftId)) throw new UserError("Post not found", 404);
    owned(await ContentDraft.findOne({ _id: input.draftId, clientId }).select("_id").lean(), "Post not found");
    and.push({ _id: input.draftId });
  } else if (input.mode === "unscored") {
    and.push(needsScore);
  }
  const result = await ContentDraft.updateMany(
    { $and: and },
    {
      $set: { "scoring.requested": true, "scoring.attempts": 0 },
      $unset: { "scoring.error": "", "scoring.retryAfter": "" },
    },
    { timestamps: false },
  );
  return { queued: result.modifiedCount };
}

export async function processScoring(options: { clientId?: string; automatic?: boolean; requestedOnly?: boolean; shouldStop?: () => boolean } = {}) {
  await connectDatabase();
  const candidates = await ContentDraft.find(eligible(options)).sort({ createdAt: -1 }).select("_id clientId").lean();
  let index = 0;
  const counts = { scored: 0, skipped: 0, failed: 0 };
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, candidates.length) }, async () => {
      while (index < candidates.length && !options.shouldStop?.()) {
        const candidate = candidates[index++];
        try {
          const result = await scoreDraft(String(candidate.clientId), String(candidate._id));
          counts[result] += 1;
        } catch (error) {
          counts.failed += 1;
          logger.error({ err: error, draftId: String(candidate._id) }, "Post scoring failed");
        }
      }
    }),
  );
  return counts;
}

const scoringGlobal = globalThis as typeof globalThis & {
  postScoringJobs?: Map<string, { rerun: boolean; promise: Promise<void> }>;
};
const jobs = (scoringGlobal.postScoringJobs ??= new Map());

/** Processes manual requests in the web server. The worker also picks up any remaining requests. */
export function startRequestedScoring(clientId: string): Promise<void> {
  const existing = jobs.get(clientId);
  if (existing) {
    existing.rerun = true;
    return existing.promise;
  }
  const job = { rerun: false, promise: Promise.resolve() };
  job.promise = (async () => {
    try {
      do {
        job.rerun = false;
        await processScoring({ clientId, requestedOnly: true });
      } while (job.rerun);
    } catch (error) {
      logger.error({ err: error, clientId }, "Requested post scoring failed");
    } finally {
      jobs.delete(clientId);
    }
  })();
  jobs.set(clientId, job);
  return job.promise;
}

export interface ScoreListOptions {
  clientId: string;
  platform?: string;
  filter?: string;
  search?: string;
  sort?: string;
  page?: number;
  limit?: number;
}

export async function listPostScores(options: ScoreListOptions) {
  await connectDatabase();
  const drafts = await ContentDraft.find({ clientId: options.clientId, ...contentFilter })
    .sort({ scheduledDate: -1, createdAt: -1, _id: -1 })
    .select("topicId platform platforms scheduledDate approvalStatus approvalSource publishingStatus error title fullContent hashtags status revisionNumber qualityScores scoring improvement improvementFrom editorialNotes factCheckPassed safetyPassed createdAt")
    .lean();
  const topics = await Topic.find({
    clientId: options.clientId,
    _id: { $in: drafts.map((draft) => draft.topicId) },
  })
    .select("title")
    .lean();
  const titles = new Map(topics.map((topic) => [String(topic._id), topic.title]));
  const now = Date.now();

  const all = drafts.map((draft) => {
    const score = draft.qualityScores?.writingScore;
    const hasScore = typeof score === "number";
    const outdated = Boolean(draft.scoring?.outdated);
    const active = Boolean(draft.scoring?.lockUntil && new Date(draft.scoring.lockUntil).getTime() > now);
    const current = hasScore && !outdated;
    const passed = current && score >= MIN_WRITING_SCORE && (draft.qualityScores?.grammarIssues?.length ?? 0) === 0;
    return {
      id: String(draft._id),
      title: draft.title || titles.get(String(draft.topicId)) || "Untitled post",
      platform: draft.platform ?? postPlatforms(draft)[0],
      platforms: postPlatforms(draft),
      scheduledDate: draft.scheduledDate ?? null,
      approvalStatus: draft.approvalStatus ?? null,
      approvalSource: draft.approvalSource ?? null,
      publishingStatus: draft.publishingStatus ?? null,
      postError: draft.error ?? "",
      fullContent: draft.fullContent,
      hashtags: draft.hashtags ?? [],
      status: draft.status,
      revisionNumber: draft.revisionNumber ?? 1,
      qualityScores: draft.qualityScores ?? null,
      notes: draft.scoring?.notes ?? draft.editorialNotes ?? "",
      scoredAt: draft.scoring?.scoredAt ?? (hasScore ? draft.createdAt : null),
      createdAt: draft.createdAt,
      factCheckPassed: Boolean(draft.factCheckPassed),
      safetyPassed: Boolean(draft.safetyPassed),
      outdated,
      active,
      queued: Boolean(draft.scoring?.requested) && !active,
      error: draft.scoring?.error ?? "",
      current,
      passed,
      previousWritingScore: draft.improvementFrom?.writingScore ?? null,
      improvement: {
        status:
          draft.improvement?.status === "running" && !isImproving(draft.improvement)
            ? "failed"
            : draft.improvement?.status ?? "idle",
        message:
          draft.improvement?.status === "running" && !isImproving(draft.improvement)
            ? "The improvement was interrupted. The original post was kept. Try again."
            : draft.improvement?.message ?? "",
        resultDraftId: draft.improvement?.resultDraftId ? String(draft.improvement.resultDraftId) : null,
        canImprove: canImprovePost(draft.status) && !isImproving(draft.improvement),
        postStatus: draft.status,
      } satisfies ImprovementState,
    };
  });

  const scored = all.filter((post) => post.current);
  const summary = {
    total: all.length,
    scored: scored.length,
    unscored: all.length - scored.length,
    passed: scored.filter((post) => post.passed).length,
    needsImprovement: scored.filter((post) => !post.passed).length,
    average: scored.length
      ? Math.round((scored.reduce((sum, post) => sum + (post.qualityScores?.writingScore ?? 0), 0) / scored.length) * 10) / 10
      : null,
      inProgress: all.filter((post) => post.active || post.queued).length,
      improving: all.filter((post) => post.improvement.status === "running").length,
    };

  const search = options.search?.trim().toLowerCase();
  const filtered = all.filter((post) => {
    if (options.platform && options.platform !== "all" && !(post.platforms as string[]).includes(options.platform)) return false;
    if (options.filter === "unscored" && post.current) return false;
    if (options.filter === "passed" && !post.passed) return false;
    if (options.filter === "needs_improvement" && (!post.current || post.passed)) return false;
    if (search && !`${post.title}\n${post.fullContent}`.toLowerCase().includes(search)) return false;
    return true;
  });

  if (options.sort === "lowest" || options.sort === "highest") {
    filtered.sort((a, b) => {
      if (a.current !== b.current) return a.current ? -1 : 1;
      if (!a.current) return 0;
      const difference = (a.qualityScores?.writingScore ?? 0) - (b.qualityScores?.writingScore ?? 0);
      return options.sort === "lowest" ? difference : -difference;
    });
  } else if (options.sort === "oldest") {
    filtered.reverse();
  }

  const limit = Math.max(1, Math.min(options.limit ?? 20, 100));
  const pages = Math.max(1, Math.ceil(filtered.length / limit));
  const page = Math.max(1, Math.min(options.page ?? 1, pages));
  return {
    items: filtered.slice((page - 1) * limit, page * limit),
    total: filtered.length,
    page,
    pages,
    summary,
  };
}
