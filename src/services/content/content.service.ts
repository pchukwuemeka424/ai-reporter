import { connectDatabase } from "@/lib/database/connection";
import { loadClientProfile, owned } from "@/lib/clients/scope";
import { ContentDraft } from "@/models/ContentDraft";
import { Topic } from "@/models/Topic";
import { ResearchSource } from "@/models/ResearchSource";
import { TopicRejectedError, UserError } from "@/lib/errors";
import { composePostText } from "@/lib/content/post-text";
import { retrieveRelevantChunks } from "@/lib/rag/retrieve";
import { evidenceFromChunks, loadTopicEvidence } from "@/services/topics/evidence.service";
import { runDailyContentGraph } from "@/workflows/daily-content/graph";
import { runRevisionGraph } from "@/workflows/content-revision/graph";
import { EditorialFeedback } from "@/models/EditorialFeedback";
import type { DailyGraphState, PlatformDraft } from "@/workflows/daily-content/graph";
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
  const profile = await loadClientProfile(clientId);
  const topic = owned(await Topic.findOne({ _id: topicId, clientId }), "Topic not found");

  const evidence =
    topic.kind === "evergreen"
      ? evidenceFromChunks(await retrieveRelevantChunks(topic.title, { clientId }))
      : await loadTopicEvidence(topic);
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
            fullContent: written.content,
            hashtags: written.hashtags,
            sourceReferences,
            qualityScores: written.quality,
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
  const profile = await loadClientProfile(options.clientId);
  const draft = owned(await ContentDraft.findOne({ _id: options.draftId, clientId: options.clientId }), "Draft not found");
  const topic = owned(await Topic.findOne({ _id: draft.topicId, clientId: options.clientId }), "Topic not found");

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
    topic.kind === "evergreen"
      ? evidenceFromChunks(await retrieveRelevantChunks(topic.title, { clientId: options.clientId }))
      : await loadTopicEvidence({ sourceIds: topic.sourceIds });
  const facts = topic.confirmedFacts?.length ? topic.confirmedFacts : [topic.description];
  const references = (draft.sourceReferences ?? []) as Array<{ title?: string; url?: string }>;
  const revised = await runRevisionGraph({
    clientId: options.clientId,
    profile,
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

  const latest = await ContentDraft.findOne({ clientId: options.clientId, topicId: topic._id, platform: draft.platform })
    .sort({ revisionNumber: -1 })
    .select("revisionNumber")
    .lean<{ revisionNumber?: number }>();
  const created = await ContentDraft.create({
    clientId: options.clientId,
    topicId: topic._id,
    workflowRunId: options.workflowRunId,
    platform: draft.platform,
    fullContent: revised.content,
    hashtags: revised.hashtags,
    sourceReferences: draft.sourceReferences,
    qualityScores: revised.quality,
    revisionNumber: (latest?.revisionNumber ?? 1) + 1,
    status: draftStatus(revised.ready, revised.factCheckPassed, revised.safetyPassed),
    factCheckPassed: revised.factCheckPassed,
    safetyPassed: revised.safetyPassed,
    editorialNotes: revised.notes,
    researchDate: draft.researchDate,
    parentDraftId: draft._id,
  });

  draft.status = "revision_requested";
  draft.approvedContentHash = undefined;
  await draft.save();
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
  administratorId: string;
}) {
  await connectDatabase();
  const draft = owned(await ContentDraft.findOne({ _id: input.draftId, clientId: input.clientId }), "Draft not found");
  if (!EDITABLE.includes(draft.status)) {
    throw new UserError("This draft can no longer be edited");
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

  const wasApproved = draft.status === "approved";
  draft.fullContent = next;
  if (wasApproved) {
    draft.status = "pending_approval";
    draft.approvedContentHash = undefined;
    draft.approvedAt = undefined;
    const { cancelPublicationForDraft } = await import("@/services/publishing/publish.service");
    await cancelPublicationForDraft(String(draft._id));
  }
  await draft.save();
  return draft;
}

export async function listDraftVersions(clientId: string, draftId: string) {
  await connectDatabase();
  const draft = owned(await ContentDraft.findOne({ _id: draftId, clientId }).lean(), "Draft not found");
  return ContentDraft.find({ clientId, topicId: draft.topicId, platform: draft.platform })
    .sort({ revisionNumber: 1 })
    .select("revisionNumber status fullContent createdAt")
    .lean();
}
