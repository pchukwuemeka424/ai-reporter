import { connectDatabase } from "@/lib/database/connection";
import { loadClientProfile, owned } from "@/lib/clients/scope";
import { profileForTopic } from "@/lib/clients/profile";
import { ContentDraft } from "@/models/ContentDraft";
import { Topic } from "@/models/Topic";
import { ResearchSource } from "@/models/ResearchSource";
import { TopicRejectedError, UserError } from "@/lib/errors";
import { composePostText } from "@/lib/content/post-text";
import { isImproving } from "@/lib/content/improvement";
import { retrieveRelevantChunks } from "@/lib/rag/retrieve";
import { evidenceFromChunks, gatherTopicEvidence, loadTopicEvidence } from "@/services/topics/evidence.service";
import { runDailyContentGraph } from "@/workflows/daily-content/graph";
import { runRevisionGraph } from "@/workflows/content-revision/graph";
import { EditorialFeedback } from "@/models/EditorialFeedback";
import type { DailyGraphState, PlatformDraft, PlatformPlan } from "@/workflows/daily-content/graph";
import type { Platform } from "@/types";

function draftStatus(ready: boolean, fact: boolean, safety: boolean) {
  if (!fact) return "fact_check_failed" as const;
  if (!safety) return "safety_failed" as const;
  if (!ready) return "quality_failed" as const;
  return "pending_approval" as const;
}

async function skipTopic(
  topic: { status: string; skipReason?: string | null; save: () => Promise<unknown> },
  reason: string,
): Promise<never> {
  topic.status = "skipped";
  topic.skipReason = reason;
  await topic.save();
  throw new TopicRejectedError(reason);
}

export async function generateDraftsForTopic(clientId: string, topicId: string, workflowRunId: string) {
  await connectDatabase();
  const topic = owned(await Topic.findOne({ _id: topicId, clientId }), "Topic not found");
  const profile = profileForTopic(await loadClientProfile(clientId), topic);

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

  const result = (await runDailyContentGraph({
    clientId,
    profile,
    workflowRunId,
    topicId: String(topic._id),
    topicTitle: topic.title,
    topicDescription: topic.description,
    pillarKey: topic.pillarKey,
    evidence,
    hook: topic.hook ?? "",
    discussionQuestion: topic.discussionQuestion ?? "",
    questionChosen: Boolean(topic.ideaBatchId),
  })) as DailyGraphState;

  if (!result.verified) {
    await skipTopic(topic, result.failureReason || "Topic verification failed");
  }

  const sourceReferences = result.evidence.map((item) => ({
    url: item.sourceUrl,
    title: item.sourceTitle,
    publisher: item.publisher,
  }));

  const drafts = [];
  for (const platform of profile.platforms) {
    const written = result.drafts[platform] as PlatformDraft | undefined;
    if (!written) continue;
    drafts.push(
      await ContentDraft.findOneAndUpdate(
        { clientId, topicId: topic._id, platform, revisionNumber: 1 },
        {
          $set: {
            workflowRunId,
            title: written.title || topic.title,
            fullContent: written.content,
            hashtags: written.hashtags,
            sourceReferences,
            qualityScores: written.quality,
            scoring: written.quality ? { scoredAt: new Date(), outdated: false, requested: false, attempts: 0 } : {},
            status: draftStatus(written.ready, written.factCheck, written.safety),
            factCheckPassed: written.factCheck,
            safetyPassed: written.safety,
            editorialNotes: written.notes,
            researchDate: new Date(),
          },
        },
        { upsert: true, returnDocument: "after" },
      ),
    );
  }

  const citedIds = result.evidence.flatMap((item) => (item.sourceId ? [item.sourceId] : []));
  const editedTitle = profile.platforms.map((platform) => result.drafts[platform]?.title?.trim()).find(Boolean);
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
    platformPlans: result.platformPlans ?? {},
    country: profile.regionalRelevance,
    skipReason: undefined,
    sourceUrls: result.evidence.map((item) => item.sourceUrl),
    ...(citedIds.length ? { sourceIds: citedIds } : {}),
  });
  await topic.save();
  await ResearchSource.updateMany({ _id: { $in: citedIds } }, { $set: { verificationStatus: "verified" } });

  return { topic, drafts, graph: result };
}

export async function reviseDraft(options: {
  clientId: string;
  draftId: string;
  instructions: string;
  workflowRunId: string;
  administratorId?: string;
  telegramUserId?: string;
}) {
  await connectDatabase();
  const draft = owned(await ContentDraft.findOne({ _id: options.draftId, clientId: options.clientId }), "Draft not found");
  const topic = owned(await Topic.findOne({ _id: draft.topicId, clientId: options.clientId }), "Topic not found");
  const profile = profileForTopic(await loadClientProfile(options.clientId), topic);

  const feedback = await EditorialFeedback.create({
    clientId: options.clientId,
    draftId: draft._id,
    originalContent: draft.fullContent,
    revisionInstructions: options.instructions,
    administratorId: options.administratorId,
    telegramUserId: options.telegramUserId,
    status: "processing",
  });

  const evidence =
    topic.kind === "evergreen" && !(topic.sourceIds?.length)
      ? evidenceFromChunks(await retrieveRelevantChunks(topic.title, { clientId: options.clientId }))
      : await loadTopicEvidence({
          clientId: options.clientId,
          title: topic.title,
          description: topic.description,
          sourceIds: topic.sourceIds,
        });
  const facts = topic.confirmedFacts?.length ? topic.confirmedFacts : [topic.description];
  const references = (draft.sourceReferences ?? []) as Array<{ title?: string; url?: string }>;
  const plans = (topic.platformPlans ?? {}) as Partial<Record<Platform, PlatformPlan>>;
  const plan = plans[draft.platform as Platform];
  const chosenByPerson = Boolean(topic.ideaBatchId);
  const revised = await runRevisionGraph({
    clientId: options.clientId,
    profile: plan?.audience ? { ...profile, audience: plan.audience } : profile,
    workflowRunId: options.workflowRunId,
    platform: draft.platform as Platform,
    topicTitle: draft.title || topic.title,
    facts,
    analysis: topic.analysis || topic.description,
    angle: topic.angle || topic.title,
    question: plan?.discussionQuestion || topic.discussionQuestion || "What control will you review first?",
    hook: plan?.hook || topic.hook || "",
    exampleScenario: plan?.exampleScenario || topic.exampleScenario || "",
    lockedHook: chosenByPerson ? topic.hook || "" : "",
    lockedQuestion: chosenByPerson ? topic.discussionQuestion || "" : "",
    sources: references.map((item) => `${item.title}: ${item.url}`),
    sourceUrls: references.flatMap((item) => (item.url ? [item.url] : [])),
    evidenceText: evidence.map((item) => item.extractedText).join("\n\n") || facts.join("\n"),
    instructions: [
      options.instructions,
      "Previous version to improve:",
      draft.fullContent,
      draft.editorialNotes ? `Reviewer notes on it: ${draft.editorialNotes}` : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
  });

  const latest = await ContentDraft.findOne({ clientId: options.clientId, topicId: topic._id, platform: draft.platform })
    .sort({ revisionNumber: -1 })
    .select("revisionNumber")
    .lean<{ revisionNumber?: number }>();
  const created = await ContentDraft.create({
    clientId: options.clientId,
    topicId: topic._id,
    workflowRunId: options.workflowRunId,
    platform: draft.platform,
    title: revised.title || draft.title || topic.title,
    fullContent: revised.content,
    hashtags: revised.hashtags,
    sourceReferences: draft.sourceReferences,
    qualityScores: revised.quality,
    scoring: revised.quality ? { scoredAt: new Date(), outdated: false, requested: false, attempts: 0 } : {},
    revisionNumber: (latest?.revisionNumber ?? 1) + 1,
    status: draftStatus(revised.ready, revised.factCheckPassed, revised.safetyPassed),
    factCheckPassed: revised.factCheckPassed,
    safetyPassed: revised.safetyPassed,
    editorialNotes: revised.notes,
    researchDate: draft.researchDate,
    parentDraftId: draft._id,
  });

  await ContentDraft.updateOne(
    { _id: draft._id },
    { $set: { status: "revision_requested" }, $unset: { approvedContentHash: "" } },
  );
  const { cancelPublicationForDraft } = await import("@/services/publishing/publish.service");
  await cancelPublicationForDraft(String(draft._id));
  feedback.revisedContent = revised.content;
  feedback.status = "completed";
  await feedback.save();
  return created;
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
  if (filters.platform) query.platform = filters.platform;
  const { RETIRED_PILLAR_KEYS } = await import("@/config/defaults");
  const { isCveHeadline } = await import("@/lib/topics/scoring");
  const retiredTopicIds = await Topic.find({
    clientId: filters.clientId,
    $or: [{ pillarKey: { $in: RETIRED_PILLAR_KEYS } }, { status: "archived" }],
  })
    .select("_id")
    .lean();
  if (retiredTopicIds.length) query.topicId = { $nin: retiredTopicIds.map((topic) => topic._id) };
  const [rawItems, total] = await Promise.all([
    ContentDraft.find(query)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("topicId")
      .lean(),
    ContentDraft.countDocuments(query),
  ]);
  const items = rawItems.filter((draft) => {
    const topic = draft.topicId as { title?: string; description?: string } | undefined;
    return !isCveHeadline(topic?.title || draft.title || "", topic?.description || draft.fullContent || "");
  });
  return { items, total: items.length === rawItems.length ? total : items.length, page, limit };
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
}) {
  await connectDatabase();
  const draft = owned(await ContentDraft.findOne({ _id: input.draftId, clientId: input.clientId }), "Draft not found");
  if (!EDITABLE.includes(draft.status)) {
    throw new UserError("This draft can no longer be edited");
  }
  if (isImproving(draft.improvement)) {
    throw new UserError("This post is being improved. Wait for it to finish before changing it.", 409);
  }
  const next = composePostText({ fullContent: input.fullContent });
  if (next.length < 40) throw new UserError("The post is too short");
  if (next === composePostText(draft)) return draft;

  await EditorialFeedback.create({
    clientId: input.clientId,
    draftId: draft._id,
    originalContent: draft.fullContent,
    revisionInstructions: "Direct text edit",
    revisedContent: next,
    administratorId: input.administratorId,
    status: "completed",
  });

  const originalStatus = draft.status;
  const originalContent = draft.fullContent;
  const wasApproved = originalStatus === "approved";
  const saved = await ContentDraft.findOneAndUpdate(
    {
      _id: draft._id,
      clientId: input.clientId,
      status: originalStatus,
      fullContent: originalContent,
      $or: [
        { "improvement.status": { $ne: "running" } },
        { "improvement.expiresAt": { $lte: new Date() } },
        { "improvement.expiresAt": null },
      ],
    },
    {
      $set: {
        fullContent: next,
        "scoring.outdated": true,
        "scoring.editedAt": new Date(),
        "scoring.attempts": 0,
        ...(wasApproved ? { status: "pending_approval" } : {}),
      },
      $unset: {
        "scoring.error": "",
        "scoring.retryAfter": "",
        ...(wasApproved ? { approvedContentHash: "", approvedAt: "" } : {}),
      },
    },
    { returnDocument: "after" },
  );
  if (!saved) {
    throw new UserError("This draft changed while you were editing it. Refresh and try again.", 409);
  }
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
  return ContentDraft.find({ clientId, topicId: draft.topicId, platform: draft.platform })
    .sort({ revisionNumber: 1 })
    .select("revisionNumber status fullContent createdAt qualityScores.writingScore scoring.outdated")
    .lean();
}
