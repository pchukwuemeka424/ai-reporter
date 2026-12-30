import { actualStructure } from "@/lib/content/editorial";
import { formatInTimeZone } from "date-fns-tz";
import { connectDatabase } from "@/lib/database/connection";
import { loadClientProfile, owned } from "@/lib/clients/scope";
import { profileForTopic } from "@/lib/clients/profile";
import { ContentDraft } from "@/models/ContentDraft";
import { Topic } from "@/models/Topic";
import { ResearchSource } from "@/models/ResearchSource";
import { DateTakenError, GenerationRejectedError, TopicRejectedError, UserError } from "@/lib/errors";
import { composePostText } from "@/lib/content/post-text";
import { dailyKeyFor, MAX_POST_LENGTH, notImproving, notPublishing } from "@/lib/content/post-state";
import { isImproving } from "@/lib/content/improvement";
import { logger } from "@/lib/logging/logger";
import { gatherTopicEvidence } from "@/services/topics/evidence.service";
import { assertNotExactDuplicate } from "@/services/content/duplicate.service";
import { expireSignOffLinks, isDuplicateKey, recheckDuplicate, replacementUpdate, reviewedFields, revisionBrief } from "@/services/content/revision";
import { runDailyContentGraph } from "@/workflows/daily-content/graph";
import { runRevisionGraph } from "@/workflows/content-revision/graph";
import { EditorialFeedback } from "@/models/EditorialFeedback";

async function skipTopic(
  topic: { status: string; skipReason?: string | null; save: () => Promise<unknown> },
  reason: string,
  error: Error = new TopicRejectedError(reason),
): Promise<never> {
  topic.status = "skipped";
  topic.skipReason = reason.slice(0, 1000);
  await topic.save();
  throw error;
}

/** Writes one post for a date. Nothing is saved unless every check passes. */
export async function generateDraftForTopic(
  clientId: string,
  topicId: string,
  workflowRunId: string,
  options: { scheduledDate?: string; beforeSave?: () => Promise<void> } = {},
) {
  await connectDatabase();
  const topic = owned(await Topic.findOne({ _id: topicId, clientId }), "Topic not found");
  const profile = profileForTopic(await loadClientProfile(clientId), topic);
  const scheduledDate = options.scheduledDate ?? formatInTimeZone(new Date(), profile.timezone, "yyyy-MM-dd");
  if (await ContentDraft.exists({ dailyKey: dailyKeyFor(clientId, scheduledDate) })) throw new DateTakenError(scheduledDate);

  const evidence = await gatherTopicEvidence({
    clientId,
    title: topic.title,
    description: topic.description,
    sourceIds: topic.sourceIds,
    kind: topic.kind,
    origin: topic.origin,
    pillarKey: topic.pillarKey,
    seedTopic: topic.seedTopic,
  });
  if (evidence.length === 0) {
    await skipTopic(topic, "No usable source text was found for this topic");
  }

  const result = await runDailyContentGraph({
    clientId,
    profile,
    workflowRunId,
    topicId: String(topic._id),
    topicTitle: topic.title,
    topicDescription: topic.description,
    pillarKey: topic.pillarKey,
    evidence,
    breaking: topic.kind === "breaking" && topic.origin !== "manual",
    hook: topic.hook ?? "",
    discussionQuestion: topic.discussionQuestion ?? "",
    questionChosen: Boolean(topic.ideaBatchId),
  });

  if (!result.verified) {
    await skipTopic(topic, result.failureReason || "Topic verification failed");
  }
  const reject = (reason: string) => skipTopic(topic, reason, new GenerationRejectedError(reason));
  const post = result.draft;
  if (!post) return reject("No post was written");
  if (!post.ready || !post.factCheckPassed || !post.safetyPassed) {
    return reject(post.notes || "The post did not pass review");
  }

  const check = await recheckDuplicate({ clientId, profile, structure: result.structure }, post);
  if (check.duplicate) return reject(check.reason);
  await options.beforeSave?.();

  const sourceReferences = result.evidence.map((item) => ({
    url: item.sourceUrl,
    title: item.sourceTitle,
    publisher: item.publisher,
  }));

  let draft;
  try {
    draft = await ContentDraft.create({
      clientId,
      topicId: topic._id,
      workflowRunId,
      platforms: profile.platforms,
      scheduledDate,
      title: post.title || topic.title,
      hashtags: post.hashtags,
      sourceReferences,
      ...reviewedFields(post),
      structure: actualStructure(result.structure, post.content, profile.callToAction),
      allowedRegions: result.allowedRegions,
      revisionNumber: 1,
      researchDate: new Date(),
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    if ((error as { keyPattern?: Record<string, unknown> }).keyPattern?.dailyKey) throw new DateTakenError(scheduledDate);
    return reject("Another post with the same text already exists");
  }

  // The post is saved. Bookkeeping failures must not turn this into a failed run.
  try {
    const citedIds = result.evidence.flatMap((item) => (item.sourceId ? [item.sourceId] : []));
    const editedTitle = post.title?.trim();
    if (editedTitle && topic.origin !== "manual" && !topic.ideaBatchId) {
      topic.title = editedTitle;
    }
    topic.set({
      status: "drafted",
      confirmedFacts: result.confirmedFacts,
      analysis: result.analysisText,
      angle: result.angle,
      discussionQuestion: result.discussionQuestion,
      hook: result.hook,
      exampleScenario: result.exampleScenario,
      metadata: { ...(topic.metadata ?? {}), plan: { audience: result.audience, takeaway: result.takeaway } },
      skipReason: undefined,
      sourceUrls: result.evidence.map((item) => item.sourceUrl),
      ...(citedIds.length ? { sourceIds: citedIds } : {}),
    });
    await topic.save();
    await ResearchSource.updateMany({ _id: { $in: citedIds } }, { $set: { verificationStatus: "verified" } });
  } catch (error) {
    logger.error({ err: error, topicId }, "The post was saved but its topic could not be updated");
  }

  return { topic, draft, graph: result };
}

/** Rewrites a post in place. If the new version fails, the saved post is left as it was. */
export async function reviseDraft(options: {
  clientId: string;
  draftId: string;
  instructions: string;
  workflowRunId: string;
  mode?: "regenerate" | "edit";
  previousStatus?: string;
  administratorId?: string;
  telegramUserId?: string;
}) {
  await connectDatabase();
  const draft = owned(await ContentDraft.findOne({ _id: options.draftId, clientId: options.clientId }).lean(), "Draft not found");
  const topic = owned(await Topic.findOne({ _id: draft.topicId, clientId: options.clientId }).lean(), "Topic not found");
  const mode = options.mode ?? (draft.status === "regenerating" ? "regenerate" : "edit");
  const previousStatus: string = draft.revisionFrom || options.previousStatus || draft.status;

  const feedback = await EditorialFeedback.create({
    clientId: options.clientId,
    draftId: draft._id,
    originalContent: draft.fullContent,
    revisionInstructions: options.instructions,
    administratorId: options.administratorId,
    telegramUserId: options.telegramUserId,
    status: "processing",
  });

  try {
    const brief = await revisionBrief({ clientId: options.clientId, workflowRunId: options.workflowRunId, draft, topic, mode });
    const revised = await runRevisionGraph({
      ...brief,
      retries: 1,
      instructions: [
        options.instructions,
        mode === "regenerate"
          ? `Write a substantially different post on this subject, with a new opening, argument and conclusion. Do not reuse wording from this previous version:\n${draft.fullContent}`
          : `Previous version to improve:\n${draft.fullContent}`,
        draft.editorialNotes ? `Reviewer notes on it: ${draft.editorialNotes}` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
    });
    if (!revised.ready || !revised.factCheckPassed || !revised.safetyPassed) {
      throw new GenerationRejectedError(revised.notes || "The new version did not pass review");
    }
    const check = await recheckDuplicate(brief, revised);
    if (check.duplicate) throw new GenerationRejectedError(check.reason);

    const update = replacementUpdate(draft, revised, brief, previousStatus);
    update.$set.workflowRunId = options.workflowRunId;
    update.$unset.improvement = "";
    const saved = await ContentDraft.findOneAndUpdate(
      {
        _id: draft._id,
        clientId: options.clientId,
        status: draft.status,
        fullContent: draft.fullContent,
        ...notPublishing(),
        ...notImproving(),
      },
      update,
      { returnDocument: "after" },
    ).catch((error: unknown) => {
      if (isDuplicateKey(error)) throw new GenerationRejectedError("Another post with the same text already exists");
      throw error;
    });
    if (!saved) throw new UserError("The post changed or was deleted while it was being rewritten", 409);

    const { cancelPublicationForDraft } = await import("@/services/publishing/publish.service");
    await cancelPublicationForDraft(String(draft._id));
    await expireSignOffLinks(draft._id);
    feedback.revisedContent = revised.content;
    feedback.status = "completed";
    await feedback.save();
    return saved;
  } catch (error) {
    await EditorialFeedback.updateOne(
      { _id: feedback._id },
      { $set: { status: "failed", error: error instanceof Error ? error.message.slice(0, 1500) : "Revision failed" } },
    );
    throw error;
  }
}

export async function listDrafts(filters: {
  clientId: string;
  status?: string;
  platform?: string;
  page?: number;
  limit?: number;
}) {
  await connectDatabase();
  const page = filters.page ?? 1;
  const limit = Math.min(filters.limit ?? 20, 100);
  const query: Record<string, unknown> = { clientId: filters.clientId };
  if (filters.status) query.status = filters.status;
  if (filters.platform) query.$or = [{ platforms: filters.platform }, { platform: filters.platform }];
  const { RETIRED_PILLAR_KEYS } = await import("@/config/defaults");
  const retiredTopicIds = await Topic.find({
    clientId: filters.clientId,
    $or: [{ pillarKey: { $in: RETIRED_PILLAR_KEYS } }, { status: "archived" }],
  })
    .select("_id")
    .lean();
  if (retiredTopicIds.length) query.topicId = { $nin: retiredTopicIds.map((topic) => topic._id) };
  const [items, total] = await Promise.all([
    ContentDraft.find(query)
      .select("-revisions")
      .sort({ scheduledDate: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("topicId")
      .lean(),
    ContentDraft.countDocuments(query),
  ]);
  return { items, total, page, limit };
}

export async function getDraftForClient(clientId: string, draftId: string) {
  await connectDatabase();
  return owned(await ContentDraft.findOne({ _id: draftId, clientId }).populate("topicId").lean(), "Draft not found");
}

const EDITABLE = ["pending_approval", "approved", "fact_check_failed", "safety_failed", "quality_failed"];

/** Saves a direct text edit. An approved draft goes back for approval of the new text. */
export async function editDraftText(input: {
  clientId: string;
  draftId: string;
  fullContent: string;
  administratorId?: string;
  telegramUserId?: string;
}) {
  await connectDatabase();
  const draft = owned(await ContentDraft.findOne({ _id: input.draftId, clientId: input.clientId }), "Draft not found");
  if (!EDITABLE.includes(draft.status)) {
    throw new UserError("This draft can no longer be edited");
  }
  if (isImproving(draft.improvement)) {
    throw new UserError("This post is being improved. Wait for it to finish before changing it.", 409);
  }
  if (draft.publishLockUntil && draft.publishLockUntil.getTime() > Date.now()) {
    throw new UserError("This post is being published right now", 409);
  }
  const next = composePostText({ fullContent: input.fullContent });
  if (next.length < 40) throw new UserError("The post is too short");
  if (next.length > MAX_POST_LENGTH) {
    throw new UserError(`The post is ${next.length} characters long. The limit is ${MAX_POST_LENGTH}.`);
  }
  if (next === composePostText(draft)) return draft;
  const contentFingerprint = await assertNotExactDuplicate(input.clientId, String(draft._id), next);

  const originalStatus = draft.status;
  const originalContent = draft.fullContent;
  const wasApproved = originalStatus === "approved";
  const saved = await ContentDraft.findOneAndUpdate(
    {
      _id: draft._id,
      clientId: input.clientId,
      status: originalStatus,
      fullContent: originalContent,
      ...notPublishing(),
      ...notImproving(),
    },
    {
      $set: {
        fullContent: next,
        contentFingerprint,
        "scoring.outdated": true,
        "scoring.editedAt": new Date(),
        "scoring.attempts": 0,
        ...(wasApproved ? { status: "pending_approval" } : {}),
      },
      $unset: {
        "scoring.error": "",
        "scoring.retryAfter": "",
        embedding: "",
        embeddingModel: "",
        error: "",
        ...(wasApproved ? { approvedContentHash: "", approvedAt: "", approvedBy: "", approvalSource: "", publishingStatus: "" } : {}),
      },
    },
    { returnDocument: "after" },
  ).catch((error: unknown) => {
    if (isDuplicateKey(error)) throw new UserError("Another post already has exactly this text", 409);
    throw error;
  });
  if (!saved) {
    throw new UserError("This draft changed while you were editing it. Refresh and try again.", 409);
  }
  await EditorialFeedback.create({
    clientId: input.clientId,
    draftId: draft._id,
    originalContent,
    revisionInstructions: "Direct text edit",
    revisedContent: next,
    administratorId: input.administratorId,
    telegramUserId: input.telegramUserId,
    status: "completed",
  });
  if (wasApproved) {
    const { cancelPublicationForDraft } = await import("@/services/publishing/publish.service");
    await cancelPublicationForDraft(String(draft._id));
  }
  const { syncTelegramDraft } = await import("@/lib/telegram/status");
  await syncTelegramDraft(String(saved._id));
  return saved;
}

export async function listDraftVersions(clientId: string, draftId: string) {
  await connectDatabase();
  const draft = owned(await ContentDraft.findOne({ _id: draftId, clientId }).lean(), "Draft not found");
  const earlier = (draft.revisions ?? []) as Array<{
    revisionNumber?: number;
    status?: string;
    fullContent?: string;
    writingScore?: number;
    replacedAt?: Date;
    createdAt?: Date;
  }>;
  return [
    ...earlier.map((item, index) => ({
      _id: `${draftId}-${item.revisionNumber ?? index + 1}`,
      revisionNumber: item.revisionNumber ?? index + 1,
      status: item.status ?? "",
      fullContent: item.fullContent ?? "",
      createdAt: item.createdAt ?? item.replacedAt,
      qualityScores: { writingScore: item.writingScore },
      scoring: { outdated: false },
    })),
    {
      _id: String(draft._id),
      revisionNumber: draft.revisionNumber ?? 1,
      status: draft.status,
      fullContent: draft.fullContent,
      createdAt: earlier.at(-1)?.replacedAt ?? draft.createdAt,
      qualityScores: { writingScore: draft.qualityScores?.writingScore },
      scoring: { outdated: Boolean(draft.scoring?.outdated) },
    },
  ];
}
