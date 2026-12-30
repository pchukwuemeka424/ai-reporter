import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { qualityOutputSchema } from "@/agents/schemas";
import { describeBrandVoice, EDITORIAL_GUIDE, MIN_WRITING_SCORE, POST_STYLE, PUBLICATION_RULES, regionRule, spellingRule } from "@/lib/content/editorial";
import { computeQualityTotal } from "@/lib/content/quality";
import type { ClientProfile, QualityScores } from "@/types";

export async function runQualityAgent(input: {
  clientId: string;
  workflowRunId: string;
  content: string;
  factCheckPassed: boolean;
  safetyPassed: boolean;
  facts: string[];
  sources: string[];
  profile?: ClientProfile;
  title?: string;
  audience?: string;
  requireWritingScore?: boolean;
  allowedRegions?: string[];
  /** An earlier post close enough that the reviewer should judge whether this one repeats it. */
  similarPost?: string;
}): Promise<QualityScores & { notes: string; editorialIssues: string[]; duplicate: boolean }> {
  const result = await runTrackedAgent({
    agentName: "editorial-quality",
    role: "editorial",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: "Score post",
    system: `${SAFETY_SYSTEM_RULES} Score the draft from 0 to 100 on each criterion.
factualAccuracy: consistency with CONFIRMED_FACTS and established knowledge.
depth: whether the post explains why and how, offers a specific insight, and treats trade-offs or implications with substance. Shallow awareness messaging, definitions and generic advice score below 60.
originality: a distinct angle and fresh expression.
engagement: whether the opening earns attention and the argument holds it. A post without a closing question can score fully.
clarity: ease of following the argument.
timeliness: relevance now. A useful evergreen subject scores around 80.
sourceQuality: how authoritative the publishers under SOURCES are. Sources are stored with the post, so it does not need to link or name them.
Vendors, products, standards and verified CVE references are acceptable when relevant.
Put in editorialIssues only serious problems that must be fixed before publishing: generic or clichéd AI phrasing, hype or artificial enthusiasm, unrelated subjects mixed together, a country-specific reference outside the permitted scope, or a forced or empty closing question. Quote the words. Otherwise return an empty list.
If SIMILAR_EARLIER_POST is supplied, set duplicateOfEarlier to true when the draft makes essentially the same argument in different words, and false when it offers a distinct point.

Also give a separate writingScore from 0 to 10 for grammar, natural English, professionalism, and focus. Read the title and every sentence of the draft carefully.
9 to 10: polished, natural, and professional, with no errors.
8: clear and natural, ready to publish, with only very minor stylistic preferences remaining.
6 to 7: understandable, but with several awkward phrases, unclear sentences, repetition, or a change of audience.
4 to 5: noticeable grammar errors or incomplete sentences, or writing that does not sound professional.
0 to 3: difficult to understand or largely incorrect.
Any clear grammar error or incomplete sentence means the writingScore must be ${MIN_WRITING_SCORE - 1} or lower.
Natural conversational questions and deliberate, clear fragments are acceptable in social posts; do not count them as grammar errors. A minor wording preference does not prevent a score of 8 or 9.
Put each grammar error or incomplete sentence in grammarIssues. Put other writing problems that must be fixed, including awkward wording, inconsistent spelling, and a title that is unclear or incorrect, in writingIssues. For each issue, quote the exact words and give a corrected version. Leave optional stylistic preferences out of these lists. Return empty lists when nothing needs fixing.
In notes, say exactly what to change. Do not inflate scores to force approval.

${POST_STYLE}

${EDITORIAL_GUIDE}

${PUBLICATION_RULES}`,
    user: [
      input.title ? wrapUntrustedContent("TITLE", input.title) : "",
      wrapUntrustedContent("DRAFT", input.content),
      wrapUntrustedContent("CONFIRMED_FACTS", input.facts.join("\n")),
      wrapUntrustedContent("SOURCES", input.sources.join("\n")),
      `Fact check passed: ${input.factCheckPassed}`,
      `Safety passed: ${input.safetyPassed}`,
      regionRule(input.allowedRegions),
      input.similarPost ? wrapUntrustedContent("SIMILAR_EARLIER_POST", input.similarPost) : "",
      input.profile
        ? [
            `Audience: ${input.audience || input.profile.audience}`,
            `Brand voice: ${describeBrandVoice(input.profile.brandVoice)}`,
            `Technical depth: ${input.profile.technicalDepth}`,
            spellingRule(input.profile),
          ].join("\n")
        : "",
      'Return JSON with factualAccuracy, depth, timeliness, engagement, originality, clarity, sourceQuality, writingScore, grammarIssues, writingIssues, editorialIssues, duplicateOfEarlier, notes. The issue fields are arrays of strings and duplicateOfEarlier is a boolean.',
    ]
      .filter(Boolean)
      .join("\n\n"),
    parse: (value) => {
      if (input.requireWritingScore) {
        const raw = (value as { writingScore?: unknown } | null)?.writingScore;
        const score = typeof raw === "number" || (typeof raw === "string" && raw.trim() !== "") ? Number(raw) : NaN;
        if (!Number.isFinite(score)) throw new Error("The reviewer did not return a writing score");
      }
      return qualityOutputSchema.parse(value);
    },
  });

  const scores = {
    factualAccuracy: clamp(result.data.factualAccuracy),
    depth: clamp(result.data.depth),
    timeliness: clamp(result.data.timeliness),
    engagement: clamp(result.data.engagement),
    originality: clamp(result.data.originality),
    clarity: clamp(result.data.clarity),
    sourceQuality: clamp(result.data.sourceQuality),
  };

  const rawWriting = result.data.writingScore;
  let writingScore = Number.isFinite(rawWriting) ? Math.max(0, Math.min(10, rawWriting)) : 0;
  if (result.data.grammarIssues.length > 0) writingScore = Math.min(writingScore, MIN_WRITING_SCORE - 1);
  writingScore = Math.round(writingScore * 10) / 10;

  const duplicate = Boolean(input.similarPost) && result.data.duplicateOfEarlier;
  const notes = [
    duplicate ? "Repeats the argument of an earlier post" : "",
    ...result.data.editorialIssues.map((issue) => `Editorial: ${issue}`),
    ...result.data.grammarIssues.map((issue) => `Grammar: ${issue}`),
    ...result.data.writingIssues.map((issue) => `Writing: ${issue}`),
    result.data.notes,
  ]
    .map((note) => note.trim())
    .filter(Boolean)
    .join(" | ");

  return {
    ...scores,
    total: computeQualityTotal(scores),
    writingScore,
    grammarIssues: result.data.grammarIssues,
    writingIssues: result.data.writingIssues,
    notes,
    editorialIssues: result.data.editorialIssues,
    duplicate,
  };
}

function clamp(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}
