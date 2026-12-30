import mongoose from "mongoose";
import { owned } from "@/lib/clients/scope";
import { notImproving, notPublishing } from "@/lib/content/post-state";
import { IMPROVABLE_STATUSES, canImprovePost, isImproving } from "@/lib/content/improvement";
import { writingPassed } from "@/lib/content/quality";
import { connectDatabase } from "@/lib/database/connection";
import { UserError } from "@/lib/errors";
import { logger } from "@/lib/logging/logger";
import { ContentDraft } from "@/models/ContentDraft";
import { Publication } from "@/models/Publication";
import { Topic } from "@/models/Topic";
import { writeAuditLog } from "@/services/audit/audit.service";
import { scoreDraft } from "@/services/content/scoring.service";
import { cancelPublicationForDraft } from "@/services/publishing/publish.service";
import { expireSignOffLinks, isDuplicateKey, recheckDuplicate, replacementUpdate, revisionBrief } from "@/services/content/revision";
import { runRevisionGraph } from "@/workflows/content-revision/graph";
import type { QualityScores } from "@/types";

const LEASE_MS = 5 * 60_000;
const MAX_ATTEMPTS = 2;

function validId(id: string) {
  if (!mongoose.isValidObjectId(id)) throw new UserError("Post not found", 404);
}

async function checkPublication(draftId: unknown) {
  if (await Publication.exists({ draftId, status: { $in: ["publishing", "published", "needs_attention"] } })) {
    throw new UserError("This post has been published or is being published, so it cannot be improved.", 409);
  }
}

export async function getImprovement(clientId: string, draftId: string) {
  await connectDatabase();
  validId(draftId);
  const draft = owned(await ContentDraft.findOne({ _id: draftId, clientId }).lean(), "Post not found");
  const running = isImproving(draft.improvement);
  const interrupted = draft.improvement?.status === "running" && !running;
  return {
    status: interrupted ? "failed" : draft.improvement?.status ?? "idle",
    message: interrupted ? "The improvement was interrupted. The original post was kept. Try again." : draft.improvement?.message ?? "",
    resultDraftId: draft.improvement?.resultDraftId ? String(draft.improvement.resultDraftId) : null,
    canImprove: canImprovePost(draft.status) && !running,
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
  await checkPublication(draft._id);

  const id = crypto.randomUUID();
  const claimed = await ContentDraft.findOneAndUpdate(
    {
      _id: draft._id,
      clientId,
      status: { $in: IMPROVABLE_STATUSES },
      ...notPublishing(),
      ...notImproving(),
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
    const brief = await revisionBrief({
      clientId,
      workflowRunId: String(draft.workflowRunId ?? draft._id),
      draft,
      topic,
      mode: "improve",
    });
    const profile = brief.profile;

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
        ...brief,
        topicTitle: previousTitle,
        instructions: [
          "Improve this post so it reads like an experienced consultant: substantive, natural and grammatically correct, aiming for 9 out of 10. Fix every problem in the reviewer feedback. Address one audience and preserve the main point, supported facts, and useful advice.",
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
    const check = await recheckDuplicate(brief, best);
    if (check.duplicate) {
      await finish("failed", `${check.reason}. The original post was kept.`);
      return;
    }

    const newScore = best.quality.writingScore;
    const message =
      originalScore !== undefined
        ? `Improved version saved. Writing score: ${originalScore}/10 → ${newScore}/10. It is waiting for your approval.`
        : `Improved version saved with a writing score of ${newScore}/10. It is waiting for your approval.`;
    const update = replacementUpdate(draft, best, brief, originalStatus);
    if (!best.hashtags?.length) update.$set.hashtags = draft.hashtags ?? [];
    if (originalScore !== undefined) {
      delete update.$unset.improvementFrom;
      update.$set.improvementFrom = { writingScore: originalScore };
    }
    update.$set.improvement = { id: improvementId, status: "completed", message, resultDraftId: draft._id };

    const saved = await ContentDraft.findOneAndUpdate(
      { ...lock, fullContent: originalContent, title: originalTitle, status: originalStatus, ...notPublishing() },
      update,
      { returnDocument: "after" },
    )
      .lean()
      .catch((error: unknown) => {
        if (isDuplicateKey(error)) throw new UserError("Another post already has this text. The original post was kept.", 409);
        throw error;
      });
    if (!saved) {
      throw new UserError("The post changed while it was being improved. Your changes were kept.", 409);
    }
    await cancelPublicationForDraft(String(draft._id));
    await expireSignOffLinks(draft._id);
    const { syncTelegramDraft } = await import("@/lib/telegram/status");
    await syncTelegramDraft(String(draft._id));
    await writeAuditLog({
      actorType: "user",
      action: "improve",
      resourceType: "content_draft",
      resourceId: String(draft._id),
      details: { revisionNumber: saved.revisionNumber, previousScore: originalScore, newScore },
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
