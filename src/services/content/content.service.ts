import { connectDatabase } from "@/lib/database/connection";
import { ContentDraft } from "@/models/ContentDraft";
import { Topic } from "@/models/Topic";
import { ResearchSource } from "@/models/ResearchSource";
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

export async function generateDraftsForTopic(topicId: string, workflowRunId: string) {
  await connectDatabase();
  const topic = await Topic.findById(topicId);
  if (!topic) throw new Error("Topic not found");

  const result = (await runDailyContentGraph({
    workflowRunId,
    topicId: String(topic._id),
    topicTitle: topic.title,
    topicDescription: topic.description,
    pillarKey: topic.pillarKey,
    sourceUrls: topic.sourceUrls ?? [],
  })) as DailyGraphState;

  if (!result.verified) {
    topic.status = "skipped";
    await topic.save();
    throw new Error(result.failureReason || "Topic verification failed");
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
    { upsert: true, new: true },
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
    { upsert: true, new: true },
  );

  topic.status = "drafted";
  await topic.save();

  await ResearchSource.updateMany(
    { url: { $in: topic.sourceUrls ?? [] } },
    { $set: { topicId: topic._id, verificationStatus: "verified" } },
  );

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
  if (!draft) throw new Error("Draft not found");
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

  const evidence = await ResearchSource.find({ topicId: topic._id }).lean();
  const revised = await runRevisionGraph({
    workflowRunId: options.workflowRunId,
    platform: draft.platform as Platform,
    topicTitle: topic.title,
    facts: [topic.description],
    analysis: draft.editorialNotes || topic.description,
    angle: topic.title,
    question: "What control will you review first?",
    sources: (draft.sourceReferences ?? []).map((item: { title?: string; url?: string }) => `${item.title} — ${item.url}`),
    evidenceText: evidence.map((item: { extractedContent?: string }) => item.extractedContent).join("\n\n") || topic.description,
    instructions: options.instructions,
  });

  const nextRevision = (draft.revisionNumber ?? 1) + 1;
  const created = await ContentDraft.create({
    topicId: topic._id,
    workflowRunId: options.workflowRunId,
    platform: draft.platform,
    fullContent: revised.content,
    hashtags: revised.hashtags,
    sourceReferences: draft.sourceReferences,
    qualityScores: revised.quality,
    revisionNumber: nextRevision,
    status: revised.ready ? "pending_approval" : revised.factCheckPassed ? (revised.safetyPassed ? "quality_failed" : "safety_failed") : "fact_check_failed",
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
