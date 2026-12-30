import { runWriter } from "@/agents/writers/writer";
import { runCopyEditor } from "@/agents/copy-editor/agent";
import { runFactCheckAgent } from "@/agents/fact-checker/agent";
import { runSafetyAgent } from "@/agents/safety/agent";
import { runQualityAgent } from "@/agents/quality/agent";
import { POST_LENGTH_LIMITS } from "@/lib/clients/profile";
import { canSubmitForApproval, linksIn, reviewNotes, validatePublicationStructure, writingPassed } from "@/lib/content/quality";
import { setTraceSource, withBranch } from "@/lib/live/context";
import { recordLiveEvent } from "@/lib/live/events";
import { logger } from "@/lib/logging/logger";
import { checkDuplicate, type DuplicateCheck, type DuplicateOptions, type StructureInfo } from "@/services/content/duplicate.service";
import type { ClientProfile, QualityScores } from "@/types";

export interface PostBrief {
  clientId: string;
  workflowRunId: string;
  profile: ClientProfile;
  topicTitle: string;
  facts: string[];
  analysis: string;
  angle: string;
  question: string;
  hook: string;
  exampleScenario: string;
  takeaway?: string;
  structure?: StructureInfo;
  allowedRegions: string[];
  avoid?: string[];
  sources: string[];
  sourceUrls: string[];
  evidenceText: string;
  lockedHook?: string;
  lockedQuestion?: string;
  revisionOf?: DuplicateOptions["revisionOf"];
}

export interface ReviewedPost {
  content: string;
  title: string;
  hashtags: string[];
  factCheckPassed: boolean;
  safetyPassed: boolean;
  quality: QualityScores | null;
  notes: string;
  ready: boolean;
  duplicate: boolean;
  check: Pick<DuplicateCheck, "fingerprint" | "embedding" | "embeddingModel"> | null;
}

export function structureRules(profile: ClientProfile, allowedRegions: string[], evidence: string) {
  const limits = POST_LENGTH_LIMITS[profile.postLength] ?? POST_LENGTH_LIMITS.medium;
  return {
    bannedPhrases: profile.bannedPhrases,
    minLength: limits.min,
    maxLength: limits.max,
    allowedRegions,
    evidence,
    callToAction: profile.callToAction,
  };
}

function cleanHashtags(tags: string[]): string[] {
  const cleaned = tags
    .map((tag) => tag.trim().replace(/^#+/, ""))
    .filter((tag) => /^[\p{L}\p{N}_]{2,40}$/u.test(tag))
    .map((tag) => `#${tag}`);
  return [...new Set(cleaned)].slice(0, 3);
}

export async function writePost(brief: PostBrief, revisionInstructions?: string) {
  const written = await runWriter({
    ...brief,
    revisionInstructions,
    lockedHook: Boolean(brief.lockedHook),
    lockedQuestion: Boolean(brief.lockedQuestion),
  });
  const edited = await runCopyEditor({
    clientId: brief.clientId,
    workflowRunId: brief.workflowRunId,
    profile: brief.profile,
    topicTitle: brief.topicTitle,
    content: written.content,
    facts: brief.facts,
    allowedRegions: brief.allowedRegions,
    lockedHook: brief.lockedHook,
    lockedQuestion: brief.lockedQuestion,
    revisionInstructions,
  });
  return { content: edited.content.trim(), title: edited.title, hashtags: cleanHashtags(written.hashtags) };
}

/** Cheap deterministic checks and duplicate detection run first, so rejected text costs no review calls. */
export async function reviewPost(
  brief: PostBrief,
  post: { content: string; title: string; hashtags: string[] },
): Promise<ReviewedPost> {
  const { clientId, workflowRunId, profile } = brief;
  const evidence = `${brief.facts.join("\n")}\n${brief.evidenceText}`;
  const base = { ...post, factCheckPassed: false, safetyPassed: false, quality: null, ready: false, duplicate: false, check: null };

  const issues = validatePublicationStructure(
    post.content,
    [...brief.sourceUrls, ...linksIn(profile.callToAction)],
    structureRules(profile, brief.allowedRegions, evidence),
  );
  if (issues.length) {
    logger.warn({ clientId, workflowRunId, issues }, "Generated post failed validation");
    return { ...base, notes: issues.join(" | ") };
  }

  const check = await checkDuplicate({
    clientId,
    content: post.content,
    structure: brief.structure,
    revisionOf: brief.revisionOf,
    ignore: profile.callToAction,
  });
  if (check.duplicate) {
    logger.warn({ clientId, workflowRunId, reason: check.reason }, "Generated post rejected as duplicate");
    return { ...base, duplicate: true, notes: `${check.reason}. Take a clearly different angle, opening and conclusion.` };
  }

  const [fact, safety] = await Promise.all([
    withBranch({ workflowRunId, from: "copy-editor" }, () =>
      runFactCheckAgent({
        clientId,
        workflowRunId,
        content: post.content,
        facts: brief.facts,
        evidenceText: brief.evidenceText,
        callToAction: profile.callToAction,
      }),
    ),
    withBranch({ workflowRunId, from: "copy-editor" }, () => runSafetyAgent({ clientId, workflowRunId, content: post.content })),
  ]);
  setTraceSource(workflowRunId, "fact-checker", `Fact check: ${fact.passed ? "passed" : "failed"}. Safety: ${safety.passed ? "passed" : "failed"}.`);
  await recordLiveEvent({
    clientId,
    workflowRunId,
    from: "safety-compliance",
    to: "editorial-quality",
    status: "completed",
    summary: `Safety review ${safety.passed ? "passed" : "failed"}`,
  });

  const { notes, editorialIssues, duplicate, ...quality } = await runQualityAgent({
    clientId,
    workflowRunId,
    content: post.content,
    factCheckPassed: fact.passed,
    safetyPassed: safety.passed,
    facts: brief.facts,
    sources: brief.sources,
    profile,
    title: post.title || brief.topicTitle,
    allowedRegions: brief.allowedRegions,
    similarPost: check.borderline?.content,
  });
  const ready =
    !duplicate &&
    editorialIssues.length === 0 &&
    canSubmitForApproval({
      factCheckPassed: fact.passed,
      safetyPassed: safety.passed,
      qualityTotal: quality.total,
      minimumScore: profile.qualityMinimumScore,
      writingPassed: writingPassed(quality),
      depth: quality.depth,
    });
  const summary = reviewNotes({ fact, safety, quality: notes, structure: [] });
  if (!ready) logger.warn({ clientId, workflowRunId, total: quality.total, notes: summary }, "Generated post failed review");
  return {
    ...post,
    factCheckPassed: fact.passed,
    safetyPassed: safety.passed,
    quality,
    notes: summary || (ready ? "" : `Quality score ${quality.total} did not meet the standard`),
    ready,
    duplicate,
    check: { fingerprint: check.fingerprint, embedding: check.embedding, embeddingModel: check.embeddingModel },
  };
}
