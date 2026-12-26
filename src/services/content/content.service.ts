import { connectDatabase } from "@/lib/database/connection";
import { ContentDraft } from "@/models/ContentDraft";
import { Topic } from "@/models/Topic";
import { ResearchSource } from "@/models/ResearchSource";
import { TopicRejectedError, UserError } from "@/lib/errors";
import { retrieveRelevantChunks } from "@/lib/rag/retrieve";
import { evidenceFromChunks, loadTopicEvidence } from "@/services/topics/evidence.service";
import { runDailyContentGraph } from "@/workflows/daily-content/graph";
import { runRevisionGraph } from "@/workflows/content-revision/graph";
import { EditorialFeedback } from "@/models/EditorialFeedback";
import type { DailyGraphState } from "@/workflows/daily-content/graph";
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

export async function generateDraftsForTopic(topicId: string, workflowRunId: string) {
  await connectDatabase();
  const topic = await Topic.findById(topicId);
  if (!topic) throw new Error("Topic not found");

  const evidence =
    topic.kind === "evergreen"
      ? evidenceFromChunks(await retrieveRelevantChunks(topic.title))
      : await loadTopicEvidence(topic);
  if (evidence.length === 0) {
    await skipTopic(topic, "No usable source text was found for this topic");
  }

  const result = (await runDailyContentGraph({
    workflowRunId,
    topicId: String(topic._id),
    topicTitle: topic.title,
    topicDescription: topic.description,
    pillarKey: topic.pillarKey,
    evidence,
  })) as DailyGraphState;

  if (!result.verified) {
    await skipTopic(topic, result.failureReason || "Topic verification failed");
  }

  const sourceReferences = result.evidence.map((item) => ({
    url: item.sourceUrl,
    title: item.sourceTitle,
    publisher: item.publisher,
  }));

  const facebook = await ContentDraft.findOneAndUpdate(
    { topicId: topic._id, platform: "facebook", revisionNumber: 1 },
    {
      $set: {
        workflowRunId,
        fullContent: result.facebookContent,
        hashtags: result.facebookHashtags,
        sourceReferences,
        qualityScores: result.facebookQuality,
        status: draftStatus(result.facebookReady, result.facebookFactCheck, result.facebookSafety),
        factCheckPassed: result.facebookFactCheck,
        safetyPassed: result.facebookSafety,
        editorialNotes: result.facebookNotes,
        researchDate: new Date(),
      },
    },
    { upsert: true, returnDocument: "after" },
  );

  const linkedin = await ContentDraft.findOneAndUpdate(
    { topicId: topic._id, platform: "linkedin", revisionNumber: 1 },
    {
      $set: {
        workflowRunId,
        fullContent: result.linkedinContent,
        hashtags: result.linkedinHashtags,
        sourceReferences,
        qualityScores: result.linkedinQuality,
        status: draftStatus(result.linkedinReady, result.linkedinFactCheck, result.linkedinSafety),
        factCheckPassed: result.linkedinFactCheck,
        safetyPassed: result.linkedinSafety,
        editorialNotes: result.linkedinNotes,
        researchDate: new Date(),
      },
    },
    { upsert: true, returnDocument: "after" },
  );

  const citedIds = result.evidence.flatMap((item) => (item.sourceId ? [item.sourceId] : []));
  topic.set({
    status: "drafted",
    confirmedFacts: result.confirmedFacts,
    analysis: result.analysisText,
    angle: result.angle,
    discussionQuestion: result.discussionQuestion,
    sourceUrls: result.evidence.map((item) => item.sourceUrl),
    ...(citedIds.length ? { sourceIds: citedIds } : {}),
  });
  await topic.save();

  await ResearchSource.updateMany({ _id: { $in: citedIds } }, { $set: { verificationStatus: "verified" } });

  return { topic, facebook, linkedin, graph: result };
}

export async function reviseDraft(options: {
  draftId: string;
  instructions: string;
  workflowRunId: string;
  administratorId?: string;
  telegramUserId?: string;
}) {
  await connectDatabase();
  const draft = await ContentDraft.findById(options.draftId);
  if (!draft) throw new UserError("Draft not found", 404);
  const topic = await Topic.findById(draft.topicId);
  if (!topic) throw new Error("Topic not found");

  const feedback = await EditorialFeedback.create({
    draftId: draft._id,
    originalContent: draft.fullContent,
    revisionInstructions: options.instructions,
    administratorId: options.administratorId,
    telegramUserId: options.telegramUserId,
    status: "processing",
  });

  const evidence =
    topic.kind === "evergreen"
      ? evidenceFromChunks(await retrieveRelevantChunks(topic.title))
      : await loadTopicEvidence({ sourceIds: topic.sourceIds });
  const facts = topic.confirmedFacts?.length ? topic.confirmedFacts : [topic.description];
  const references = (draft.sourceReferences ?? []) as Array<{ title?: string; url?: string }>;
  const revised = await runRevisionGraph({
    workflowRunId: options.workflowRunId,
    platform: draft.platform as Platform,
    topicTitle: topic.title,
    facts,
    analysis: topic.analysis || topic.description,
    angle: topic.angle || topic.title,
    question: topic.discussionQuestion || "What control will you review first?",
    sources: references.map((item) => `${item.title} — ${item.url}`),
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

  const latest = await ContentDraft.findOne({ topicId: topic._id, platform: draft.platform })
    .sort({ revisionNumber: -1 })
    .select("revisionNumber")
    .lean<{ revisionNumber?: number }>();
  const nextRevision = (latest?.revisionNumber ?? 1) + 1;
  const created = await ContentDraft.create({
    topicId: topic._id,
    workflowRunId: options.workflowRunId,
    platform: draft.platform,
    fullContent: revised.content,
    hashtags: revised.hashtags,
    sourceReferences: draft.sourceReferences,
    qualityScores: revised.quality,
    revisionNumber: nextRevision,
    status: draftStatus(revised.ready, revised.factCheckPassed, revised.safetyPassed),
    factCheckPassed: revised.factCheckPassed,
    safetyPassed: revised.safetyPassed,
    editorialNotes: revised.notes,
    researchDate: draft.researchDate,
    parentDraftId: draft._id,
  });

  draft.status = "revision_requested";
  await draft.save();

  feedback.revisedContent = revised.content;
  feedback.status = "completed";
  await feedback.save();

  return created;
}

export async function listDrafts(filters: { status?: string; platform?: string; page?: number; limit?: number }) {
  await connectDatabase();
  const page = filters.page ?? 1;
  const limit = Math.min(filters.limit ?? 20, 100);
  const query: Record<string, unknown> = {};
  if (filters.status) query.status = filters.status;
  if (filters.platform) query.platform = filters.platform;
  const [items, total] = await Promise.all([
    ContentDraft.find(query)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("topicId")
      .lean(),
    ContentDraft.countDocuments(query),
  ]);
  return { items, total, page, limit };
}
