import { loadClientProfile } from "@/lib/clients/scope";
import { profileForTopic } from "@/lib/clients/profile";
import { actualStructure, availableFormats, CLOSING_STYLES, OPENING_STYLES } from "@/lib/content/editorial";
import { EDITORIAL_VERSION } from "@/lib/content/post-state";
import { fingerprintPostText } from "@/lib/content/post-text";
import { findGenericPhrase } from "@/lib/content/quality";
import { allowedRegionsFor, unexpectedRegions } from "@/lib/content/regions";
import { SignOffLink } from "@/models/SignOffLink";
import { retrieveRelevantChunks } from "@/lib/rag/retrieve";
import { checkDuplicate, recentPostShapes, type StructureInfo } from "@/services/content/duplicate.service";
import { evidenceFromChunks, loadTopicEvidence } from "@/services/topics/evidence.service";
import type { PostBrief, ReviewedPost } from "@/workflows/daily-content/review";
import type { QualityScores } from "@/types";

export const MAX_REVISION_HISTORY = 20;

export interface StoredDraft {
  _id: unknown;
  title?: string | null;
  fullContent: string;
  status: string;
  hashtags?: string[] | null;
  revisionNumber?: number | null;
  sourceReferences?: Array<{ title?: string | null; url?: string | null; publisher?: string | null }> | null;
  qualityScores?: { writingScore?: number | null; total?: number | null } | null;
  structure?: { format?: string | null; opening?: string | null; closing?: string | null } | null;
  editorialVersion?: number | null;
  allowedRegions?: string[] | null;
  createdAt?: Date;
}

interface StoredTopic {
  title: string;
  description: string;
  kind?: string | null;
  sourceIds?: unknown[] | null;
  confirmedFacts?: string[] | null;
  analysis?: string | null;
  angle?: string | null;
  discussionQuestion?: string | null;
  hook?: string | null;
  exampleScenario?: string | null;
  ideaBatchId?: string | null;
  country?: string | null;
  audience?: string | null;
  metadata?: unknown;
}

export function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: number })?.code === 11000;
}

/** Fields every reviewed post is saved with. */
export function reviewedFields(post: ReviewedPost) {
  const quality: (QualityScores & { notes?: string }) | null = post.quality ? { ...post.quality } : null;
  if (quality) delete quality.notes;
  return {
    fullContent: post.content,
    contentFingerprint: post.check?.fingerprint ?? fingerprintPostText(post.content),
    ...(post.check?.embedding?.length ? { embedding: post.check.embedding, embeddingModel: post.check.embeddingModel } : {}),
    editorialVersion: EDITORIAL_VERSION,
    qualityScores: quality ?? {},
    scoring: quality ? { scoredAt: new Date(), notes: post.notes, outdated: false, requested: false, attempts: 0 } : {},
    status: "pending_approval",
    factCheckPassed: post.factCheckPassed,
    safetyPassed: post.safetyPassed,
    editorialNotes: post.notes,
  };
}

/** The update that replaces a post's text in place and keeps the old version in its history. */
export function replacementUpdate(draft: StoredDraft, post: ReviewedPost, brief: PostBrief, previousStatus = draft.status) {
  const number = draft.revisionNumber ?? 1;
  const set: Record<string, unknown> = {
    ...reviewedFields(post),
    title: post.title || draft.title || brief.topicTitle,
    hashtags: post.hashtags ?? [],
    revisionNumber: number + 1,
    allowedRegions: brief.allowedRegions,
    ...(brief.structure?.format ? { structure: actualStructure(brief.structure, post.content, brief.profile.callToAction) } : {}),
  };
  const unset: Record<string, string> = {
    approvedContentHash: "",
    approvedAt: "",
    approvedBy: "",
    approvalSource: "",
    publishingStatus: "",
    error: "",
    revisionFrom: "",
    revisionRequestedAt: "",
    improvementFrom: "",
    ...(post.check?.embedding?.length ? {} : { embedding: "", embeddingModel: "" }),
  };
  return {
    $set: set,
    $unset: unset,
    $push: {
      revisions: {
        $each: [
          {
            revisionNumber: number,
            title: draft.title ?? undefined,
            fullContent: draft.fullContent,
            status: previousStatus,
            writingScore: draft.qualityScores?.writingScore ?? undefined,
            qualityTotal: draft.qualityScores?.total ?? undefined,
            replacedAt: new Date(),
          },
        ],
        $slice: -MAX_REVISION_HISTORY,
      },
    },
  };
}

/** Checks again just before saving, in case another post was saved during review. */
export async function recheckDuplicate(brief: Pick<PostBrief, "clientId" | "profile" | "structure" | "revisionOf">, post: ReviewedPost) {
  return checkDuplicate({
    clientId: brief.clientId,
    content: post.content,
    structure: brief.structure,
    revisionOf: brief.revisionOf,
    cached: post.check ?? undefined,
    ignore: brief.profile.callToAction,
  });
}

function pickOther(options: readonly string[], avoid: Array<string | null | undefined>): string {
  const fresh = options.filter((option) => !avoid.includes(option));
  const pool = fresh.length ? fresh : options;
  return pool[Math.floor(Math.random() * pool.length)];
}

/** Rebuilds the brief for an existing post from the verified material it was written with. */
export async function revisionBrief(input: {
  clientId: string;
  workflowRunId: string;
  draft: StoredDraft;
  topic: StoredTopic;
  mode: "regenerate" | "edit" | "improve";
}): Promise<PostBrief> {
  const { clientId, draft, topic, mode } = input;
  const base = profileForTopic(await loadClientProfile(clientId), topic);
  const current = draft.editorialVersion === EDITORIAL_VERSION;
  const plan = (current ? ((topic.metadata as { plan?: { audience?: string; takeaway?: string } } | undefined)?.plan ?? {}) : {});
  const profile = plan.audience && plan.audience !== base.audience ? { ...base, audience: plan.audience } : base;

  const evidence =
    topic.kind === "evergreen" && !topic.sourceIds?.length
      ? evidenceFromChunks(await retrieveRelevantChunks(topic.title, { clientId }))
      : await loadTopicEvidence({ clientId, title: topic.title, description: topic.description, sourceIds: topic.sourceIds ?? [] });
  const facts = topic.confirmedFacts?.length ? [...topic.confirmedFacts] : [topic.description];
  const evidenceText = evidence.map((item) => `${item.sourceTitle ?? ""}\n${item.extractedText}`).join("\n\n") || facts.join("\n");
  const references = draft.sourceReferences ?? [];
  const allowedRegions = current
    ? [...(draft.allowedRegions ?? [])]
    : allowedRegionsFor({
        chosenRegion: profile.regionalRelevance,
        topicText: `${topic.title} ${topic.description}`,
        evidenceText: `${facts.join("\n")}\n${evidenceText}`,
      });

  const recent = await recentPostShapes(clientId, String(draft._id));
  const previous: StructureInfo | undefined = draft.structure?.format
    ? { format: draft.structure.format, opening: draft.structure.opening ?? "", closing: draft.structure.closing ?? "" }
    : undefined;
  const regenerate = mode === "regenerate";
  const structure: StructureInfo | undefined = regenerate
    ? {
        format: pickOther(availableFormats([previous?.format ?? "", ...recent.structures.map((item) => item.format)], topic.kind === "breaking"), []),
        opening: pickOther(OPENING_STYLES, [previous?.opening, recent.structures[0]?.opening]),
        closing: pickOther(CLOSING_STYLES.filter((item) => item !== "question"), [previous?.closing, recent.structures[0]?.closing]),
      }
    : previous;

  const usable = (text?: string | null) =>
    text && !findGenericPhrase(text) && unexpectedRegions(text, allowedRegions).length === 0 ? text : "";
  // A hook or question the person chose survives an edit only while it is still part of the post.
  const keep = (text?: string | null) =>
    !regenerate && topic.ideaBatchId && usable(text) && (!current || draft.fullContent.includes(text!.trim())) ? text! : "";

  return {
    clientId,
    workflowRunId: input.workflowRunId,
    profile,
    topicTitle: draft.title || topic.title,
    facts,
    analysis: topic.analysis || topic.description,
    angle: topic.angle || topic.title,
    question: regenerate ? "" : usable(topic.discussionQuestion),
    hook: regenerate ? "" : keep(topic.hook),
    exampleScenario: regenerate || !current ? "" : topic.exampleScenario || "",
    takeaway: plan.takeaway ?? "",
    structure,
    allowedRegions,
    avoid: recent.summaries,
    lockedHook: keep(topic.hook),
    lockedQuestion: keep(topic.discussionQuestion),
    sources: references.map((item) => `${item.publisher ? `${item.publisher}: ` : ""}${item.title ?? ""}`),
    sourceUrls: references.flatMap((item) => (item.url ? [item.url] : [])),
    evidenceText,
    revisionOf: { id: String(draft._id), previous: draft.fullContent, mode },
  };
}

/** Sign-off links were issued for the earlier version of the post. */
export async function expireSignOffLinks(draftId: unknown) {
  await SignOffLink.deleteMany({ draftId });
}
