import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { qualityOutputSchema } from "@/agents/schemas";
import { describeBrandVoice, EDITORIAL_GUIDE, MIN_WRITING_SCORE, PLATFORM_STYLE, spellingRule } from "@/lib/content/editorial";
import { computeQualityTotal } from "@/lib/content/quality";
import type { ClientProfile, QualityScores } from "@/types";

export async function runQualityAgent(input: {
  clientId: string;
  workflowRunId: string;
  platform: "facebook" | "linkedin";
  content: string;
  factCheckPassed: boolean;
  safetyPassed: boolean;
  facts: string[];
  sources: string[];
  profile?: ClientProfile;
  title?: string;
  audience?: string;
  requireWritingScore?: boolean;
}): Promise<QualityScores & { notes: string }> {
  const voice = input.platform === "linkedin" ? "professional but conversational LinkedIn voice" : "plain, personal Facebook voice";
  const result = await runTrackedAgent({
    agentName: "editorial-quality",
    role: "editorial",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: `Score ${input.platform} draft`,
    system: `${SAFETY_SYSTEM_RULES} Score the draft from 0 to 100 on each criterion. Judge factualAccuracy against CONFIRMED_FACTS, and sourceQuality on how authoritative the publishers under SOURCES are. The sources are stored with the post, so it does not need to link or name them all. Judge originality, clarity, and fit for the ${voice}. This is a short social post, so do not mark it down for leaving out attack tactics, detection steps, or incident details. For engagement, judge whether the opening gives readers a reason to continue, whether the example makes the risk feel real, and whether readers could answer the closing question from their own experience. Mark down filler, sales talk, engagement bait, news-recap copy, CVE bulletins, and writing that sounds machine-made. Mark the draft down if it names a country or an organisation.

Also give a separate writingScore from 0 to 10 for grammar, natural English, professionalism, and focus. Read the title and every sentence of the draft carefully.
9 to 10: polished, natural, and professional, with no errors.
8: clear and natural, ready to publish, with only very minor stylistic preferences remaining.
6 to 7: understandable, but with several awkward phrases, unclear sentences, repetition, or a change of audience.
4 to 5: noticeable grammar errors or incomplete sentences, or writing that does not sound professional.
0 to 3: difficult to understand or largely incorrect.
Any clear grammar error or incomplete sentence means the writingScore must be ${MIN_WRITING_SCORE - 1} or lower.
Natural conversational questions and deliberate, clear fragments are acceptable in social posts; do not count them as grammar errors. A minor wording preference does not prevent a score of 8 or 9.
Put each grammar error or incomplete sentence in grammarIssues. Put other writing problems that must be fixed, including awkward wording, unexplained jargon, inconsistent spelling, and a title that is unclear or incorrect, in writingIssues. For each issue, quote the exact words and give a corrected version. Leave optional stylistic preferences out of these lists. Return empty lists when nothing needs fixing.
In notes, say exactly what to change. Do not inflate scores to force approval.

${EDITORIAL_GUIDE}`,
    user: [
      input.title ? wrapUntrustedContent("TITLE", input.title) : "",
      wrapUntrustedContent("DRAFT", input.content),
      wrapUntrustedContent("CONFIRMED_FACTS", input.facts.join("\n")),
      wrapUntrustedContent("SOURCES", input.sources.join("\n")),
      `Fact check passed: ${input.factCheckPassed}`,
      `Safety passed: ${input.safetyPassed}`,
      `Required voice: ${voice}. ${PLATFORM_STYLE[input.platform]}`,
      input.profile
        ? [
            `Audience: ${input.audience || input.profile.audience}`,
            `Brand voice: ${describeBrandVoice(input.profile.brandVoice)}`,
            `Technical depth: ${input.profile.technicalDepth}`,
            spellingRule(input.profile),
          ].join("\n")
        : "",
      'Return JSON with factualAccuracy, timeliness, engagement, originality, clarity, sourceQuality, writingScore, grammarIssues, writingIssues, notes. grammarIssues and writingIssues are arrays of strings.',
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

  const notes = [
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
  };
}

function clamp(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}
