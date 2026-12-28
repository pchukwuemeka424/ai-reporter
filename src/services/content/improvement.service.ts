import mongoose from "mongoose";
import { loadClientProfile, owned } from "@/lib/clients/scope";
import { profileForTopic } from "@/lib/clients/profile";
import { IMPROVABLE_STATUSES, canImprovePost, isImproving } from "@/lib/content/improvement";
import { writingPassed } from "@/lib/content/quality";
import { connectDatabase } from "@/lib/database/connection";
import { UserError } from "@/lib/errors";
import { logger } from "@/lib/logging/logger";
import { retrieveRelevantChunks } from "@/lib/rag/retrieve";
import { ContentDraft } from "@/models/ContentDraft";
import { Publication } from "@/models/Publication";
import { Topic } from "@/models/Topic";
import { writeAuditLog } from "@/services/audit/audit.service";
import { scoreDraft } from "@/services/content/scoring.service";
import { cancelPublicationForDraft } from "@/services/publishing/publish.service";
import { evidenceFromChunks, loadTopicEvidence } from "@/services/topics/evidence.service";
import { runRevisionGraph } from "@/workflows/content-revision/graph";
import type { PlatformPlan } from "@/workflows/daily-content/graph";
import type { Platform, QualityScores } from "@/types";

const LEASE_MS = 5 * 60_000;
const MAX_ATTEMPTS = 2;

function validId(id: string) {
  if (!mongoose.isValidObjectId(id)) throw new UserError("Post not found", 404);
}

async function checkPublication(draftId: unknown) {
  const publication = await Publication.findOne({ draftId }).select("status").lean();
  if (publication && ["publishing", "published", "needs_attention"].includes(publication.status)) {
    throw new UserError("This post has been published or is being published, so it cannot be improved.", 409);
  }
}

export async function getImprovement(clientId: string, draftId: string) {
  await connectDatabase();
  validId(draftId);
  const draft = owned(await ContentDraft.findOne({ _id: draftId, clientId }).lean(), "Post not found");
  const newer = await ContentDraft.exists({
    clientId,
    topicId: draft.topicId,
    platform: draft.platform,
    revisionNumber: { $gt: draft.revisionNumber ?? 1 },
  });
  const running = isImproving(draft.improvement);
  const interrupted = draft.improvement?.status === "running" && !running;
  return {
    status: interrupted ? "failed" : draft.improvement?.status ?? "idle",
    message: interrupted ? "The improvement was interrupted. The original post was kept. Try again." : draft.improvement?.message ?? "",
    resultDraftId: draft.improvement?.resultDraftId ? String(draft.improvement.resultDraftId) : null,
    canImprove: canImprovePost(draft.status) && !newer && !running,
    postStatus: draft.status,
  };
}

export async function requestImprovement(clientId: string, draftId: string) {
  await connectDatabase();
  validId(draftId);
  const draft = owned(await ContentDraft.findOne({ _id: draftId, clientId }).lean(), "Post not found");
  if (isImproving(draft.improvement)) throw new UserError("This post is already being improved.", 409);
  if (!canImprovePost(draft.status)) {
    throw new UserError("This post cannot be improved in its current status.", 409);
  }
  const newer = await ContentDraft.exists({
    clientId,
    topicId: draft.topicId,
    platform: draft.platform,
    revisionNumber: { $gt: draft.revisionNumber ?? 1 },
  });
  if (newer) throw new UserError("A newer version of this post exists. Improve the latest version.", 409);
  await checkPublication(draft._id);

  const id = crypto.randomUUID();
  const claimed = await ContentDraft.findOneAndUpdate(
    {
      _id: draft._id,
      clientId,
      status: { $in: IMPROVABLE_STATUSES },
      $or: [
        { "improvement.status": { $ne: "running" } },
        { "improvement.expiresAt": { $lte: new Date() } },
        { "improvement.expiresAt": null },
      ],
    },
    {
      $set: {
        improvement: {
          id,
          status: "running",
          expiresAt: new Date(Date.now() + LEASE_MS),
          message: "Improving the post using the reviewer's feedback…",
        },
      },
    },
    { returnDocument: "after", timestamps: false },
  ).lean();
  if (!claimed) throw new UserError("This post is already being improved or has changed. Refresh and try again.", 409);
  return { id };
}

type Candidate = Awaited<ReturnType<typeof runRevisionGraph>>;

export async function runImprovement(clientId: string, draftId: string, improvementId: string) {
  await connectDatabase();
  const lock = { _id: draftId, clientId, "improvement.id": improvementId, "improvement.status": "running" };
  const renew = setInterval(() => {
    void ContentDraft.updateOne(
      lock,
      { $set: { "improvement.expiresAt": new Date(Date.now() + LEASE_MS) } },
      { timestamps: false },
    ).catch((error) => logger.error({ err: error }, "Could not renew post improvement lock"));
  }, 60_000);
  renew.unref?.();

  const finish = async (status: "completed" | "failed", message: string) => {
    await ContentDraft.updateOne(
      lock,
      { $set: { "improvement.status": status, "improvement.message": message }, $unset: { "improvement.expiresAt": "" } },
      { timestamps: false },
    );
  };

  try {
    let draft = owned(await ContentDraft.findOne({ _id: draftId, clientId }).lean(), "Post not found");
    const originalContent = draft.fullContent;
    const originalStatus = draft.status;
    const originalTitle = draft.title ?? null;

    if (typeof draft.qualityScores?.writingScore !== "number" || draft.scoring?.outdated || draft.scoring?.requested) {
      await scoreDraft(clientId, draftId);
      for (let wait = 0; wait < 60; wait++) {
        draft = owned(await ContentDraft.findOne({ _id: draftId, clientId }).lean(), "Post not found");
        const scoring = draft.scoring?.lockUntil && new Date(draft.scoring.lockUntil).getTime() > Date.now();
        if (!scoring) break;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
    draft = owned(await ContentDraft.findOne({ _id: draftId, clientId }).lean(), "Post not found");
    if (draft.fullContent !== originalContent || draft.status !== originalStatus) {
      throw new UserError("The post changed while it was being improved. Your changes were kept.", 409);
    }

    const topic = owned(await Topic.findOne({ _id: draft.topicId, clientId }), "Topic not found");
    const baseProfile = await loadClientProfile(clientId);
    const profile = profileForTopic(baseProfile, topic);
    const platform = draft.platform as Platform;
    const plans = (topic.platformPlans ?? {}) as Partial<Record<Platform, PlatformPlan>>;
    const plan = plans[platform];
    const evidence =
      topic.kind === "evergreen" && !topic.sourceIds?.length
        ? evidenceFromChunks(await retrieveRelevantChunks(topic.title, { clientId }))
        : await loadTopicEvidence({ clientId, title: topic.title, description: topic.description, sourceIds: topic.sourceIds });
    const facts = topic.confirmedFacts?.length ? topic.confirmedFacts : [topic.description];
    const references = (draft.sourceReferences ?? []) as Array<{ title?: string; url?: string }>;
    const chosenByPerson = Boolean(topic.ideaBatchId);
    const workflowRunId = String(draft.workflowRunId ?? draft._id);

    const originalScore =
      !draft.scoring?.outdated && typeof draft.qualityScores?.writingScore === "number"
        ? draft.qualityScores.writingScore
        : undefined;
    const originalPassed =
      originalScore !== undefined &&
      writingPassed(draft.qualityScores as QualityScores) &&
      draft.factCheckPassed &&
      draft.safetyPassed &&
      (draft.qualityScores?.total ?? 0) >= profile.qualityMinimumScore;

    const feedback = draft.scoring?.outdated
      ? ""
      : [
          draft.scoring?.notes ?? draft.editorialNotes ?? "",
          ...(draft.qualityScores?.grammarIssues ?? []),
          ...(draft.qualityScores?.writingIssues ?? []),
        ]
          .filter(Boolean)
          .join("\n");

    let previousContent = draft.fullContent;
    let previousTitle = draft.title || topic.title;
    let previousNotes = feedback;
    let best: Candidate | null = null;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      await ContentDraft.updateOne(
        lock,
        {
          $set: {
            "improvement.message":
              attempt === 1
                ? "Rewriting the post and checking the new version…"
                : "Trying another revision to reach the writing standard…",
          },
        },
        { timestamps: false },
      );
      const candidate = await runRevisionGraph({
        clientId,
        profile: plan?.audience ? { ...profile, audience: plan.audience } : profile,
        workflowRunId,
        platform,
        topicTitle: previousTitle,
        facts,
        analysis: topic.analysis || topic.description,
        angle: topic.angle || topic.title,
        question: plan?.discussionQuestion || topic.discussionQuestion || "What control will you review first?",
        hook: chosenByPerson ? topic.hook || "" : "",
        exampleScenario: plan?.exampleScenario || topic.exampleScenario || "",
        lockedHook: chosenByPerson ? topic.hook || "" : "",
        lockedQuestion: chosenByPerson ? topic.discussionQuestion || "" : "",
        sources: references.map((item) => `${item.title}: ${item.url}`),
        sourceUrls: references.flatMap((item) => (item.url ? [item.url] : [])),
        evidenceText: evidence.map((item) => item.extractedText).join("\n\n") || facts.join("\n"),
        instructions: [
          "Improve this post so its writing is natural, grammatically correct, and professional, aiming for 9 out of 10. Fix every problem in the reviewer feedback. Address one audience and preserve the main point, supported facts, and useful advice.",
          `Previous version to improve:\n${previousContent}`,
          previousNotes ? `Reviewer feedback:\n${previousNotes}` : "",
        ]
          .filter(Boolean)
          .join("\n\n"),
      });

      const score = candidate.quality?.writingScore ?? 0;
      const better =
        candidate.ready &&
        candidate.content.trim() !== originalContent.trim() &&
        (!originalPassed || originalScore === undefined || score >= originalScore);
      if (better) {
        best = candidate;
        break;
      }
      previousContent = candidate.content;
      previousTitle = candidate.title || previousTitle;
      previousNotes =
        candidate.notes ||
        (candidate.ready
          ? `The previous attempt scored ${score}/10. Write a clearer and more natural version that scores at least ${originalScore ?? 8}/10.`
          : "");
    }

    if (!best || !best.quality) {
      await finish(
        "failed",
        `The new versions did not improve this post enough. The original post was kept.${previousNotes ? ` Reviewer feedback: ${previousNotes.slice(0, 500)}` : ""}`,
      );
      return;
    }

    await checkPublication(draft._id);
    const latest = await ContentDraft.findOne({ clientId, topicId: topic._id, platform })
      .sort({ revisionNumber: -1 })
      .select("revisionNumber")
      .lean();
    if (latest && (latest.revisionNumber ?? 1) > (draft.revisionNumber ?? 1)) {
      throw new UserError("A newer version of this post was created. The improvement was not saved.", 409);
    }

    const quality: QualityScores & { notes?: string } = { ...best.quality };
    delete quality.notes;

    // Claim the original before creating the new version, so concurrent edits cannot be overwritten.
    const claimed = await ContentDraft.findOneAndUpdate(
      {
        ...lock,
        fullContent: originalContent,
        title: originalTitle,
        status: originalStatus,
      },
      {
        $set: { status: "revision_requested" },
        $unset: { approvedContentHash: "" },
      },
      { returnDocument: "after" },
    ).lean();
    if (!claimed) {
      throw new UserError("The post changed while it was being improved. Your changes were kept.", 409);
    }

    let created;
    try {
      created = await ContentDraft.create({
        clientId,
        topicId: topic._id,
        workflowRunId,
        platform,
        title: best.title || draft.title || topic.title,
        fullContent: best.content,
        hashtags: best.hashtags?.length ? best.hashtags : draft.hashtags,
        sourceReferences: draft.sourceReferences,
        qualityScores: quality,
        scoring: { scoredAt: new Date(), notes: best.notes, outdated: false, requested: false, attempts: 0 },
        revisionNumber: (latest?.revisionNumber ?? draft.revisionNumber ?? 1) + 1,
        status: "pending_approval",
        factCheckPassed: best.factCheckPassed,
        safetyPassed: best.safetyPassed,
        editorialNotes: best.notes,
        researchDate: draft.researchDate,
        parentDraftId: draft._id,
        ...(originalScore !== undefined ? { improvementFrom: { writingScore: originalScore } } : {}),
      });
    } catch (error) {
      await ContentDraft.updateOne(
        { _id: draft._id, clientId, status: "revision_requested" },
        {
          $set: {
            status: originalStatus,
            ...(draft.approvedContentHash ? { approvedContentHash: draft.approvedContentHash } : {}),
          },
        },
      );
      throw error;
    }

    const newScore = best.quality.writingScore;
    const message =
      originalScore !== undefined
        ? `Improved version saved. Writing score: ${originalScore}/10 → ${newScore}/10. It is waiting for your approval.`
        : `Improved version saved with a writing score of ${newScore}/10. It is waiting for your approval.`;
    await ContentDraft.updateOne(
      lock,
      {
        $set: {
          "improvement.status": "completed",
          "improvement.message": message,
          "improvement.resultDraftId": created._id,
        },
        $unset: { "improvement.expiresAt": "" },
      },
      { timestamps: false },
    );
    await cancelPublicationForDraft(String(draft._id));
    const { syncTelegramDraft } = await import("@/lib/telegram/status");
    await syncTelegramDraft(String(draft._id));
    await writeAuditLog({
      actorType: "user",
      action: "improve",
      resourceType: "content_draft",
      resourceId: String(draft._id),
      details: { improvedDraftId: String(created._id), previousScore: originalScore, newScore },
    }).catch((error) => logger.error({ err: error }, "Could not record post improvement"));
  } catch (error) {
    logger.error({ err: error, draftId }, "Post improvement failed");
    await finish(
      "failed",
      error instanceof UserError ? error.message : "The post could not be improved. The original post was kept. Try again.",
    );
  } finally {
    clearInterval(renew);
  }
}
