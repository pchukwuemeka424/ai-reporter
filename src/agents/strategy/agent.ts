import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { strategyOutputSchema } from "@/agents/schemas";
import { availableFormats, CLOSING_STYLES, describeBrandVoice, OPENING_STYLES, POST_FORMATS, regionRule, spellingRule } from "@/lib/content/editorial";
import type { ClientProfile } from "@/types";

export interface PostStructure {
  format: string;
  opening: string;
  closing: string;
}

export async function runStrategyAgent(input: {
  clientId: string;
  workflowRunId: string;
  topicTitle: string;
  pillarKey: string;
  riskSummary: string;
  profile: ClientProfile;
  /** Set when a person already chose the hook or question. */
  chosenHook?: string;
  chosenQuestion?: string;
  suggestedQuestion?: string;
  /** Most recent first. */
  recentStructures?: PostStructure[];
  recentOpenings?: string[];
  breaking?: boolean;
  chosenRegions?: string[];
  candidateRegions?: string[];
}) {
  const recent = input.recentStructures ?? [];
  const formats = availableFormats(recent.map((item) => item.format), input.breaking);
  const questionsLately = recent.slice(0, 2).filter((item) => item.closing === "question").length;
  const closings = questionsLately >= 2 && !input.chosenQuestion ? CLOSING_STYLES.filter((item) => item !== "question") : [...CLOSING_STYLES];
  const candidates = input.candidateRegions ?? [];

  const result = await runTrackedAgent({
    agentName: "editorial-standards",
    role: "editorial",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: `Plan the post: ${input.topicTitle}`,
    system: `${SAFETY_SYSTEM_RULES} You are the editorial strategist. Plan one post that will run unchanged on LinkedIn and Facebook.
angle: the single central idea, stated as one arguable or instructive sentence.
audience: the readers this idea serves best, within the supplied audience.
format: the key of the structure that best fits the idea, chosen from the available formats.
openingStyle and hook: choose an opening style that differs from recent posts and write one natural opening sentence. It must be accurate and specific.
exampleScenario: an optional practical illustration in one or two sentences, phrased as a general or conditional situation. Leave it empty if the post is stronger without one. No invented statistics or real victims.
takeaway: what the reader should understand or do differently.
closingStyle and discussionQuestion: end with a question only when there is a genuinely interesting one that practitioners would want to answer. Otherwise choose another closing and leave discussionQuestion empty.
requiredRegions: list a region from the candidates only if the subject cannot be discussed sensibly without it. Usually this is empty.
Do not use dashes as punctuation or stock phrases.`,
    user: [
      `Subject: ${input.topicTitle}`,
      `Category: ${input.pillarKey}`,
      `Audience: ${input.profile.audience}`,
      `Brand voice: ${describeBrandVoice(input.profile.brandVoice)}`,
      `Technical depth: ${input.profile.technicalDepth}`,
      spellingRule(input.profile),
      regionRule(input.chosenRegions),
      candidates.length ? `Candidate regions: ${candidates.join(", ")}` : "Candidate regions: none. Return an empty requiredRegions list.",
      `Available formats:\n${formats.map((key) => `${key}: ${POST_FORMATS[key]}`).join("\n")}`,
      `Opening styles: ${OPENING_STYLES.join(", ")}`,
      `Closing styles: ${closings.join(", ")}`,
      recent.length ? `Recent structures (newest first): ${recent.map((item) => `${item.format}/${item.opening}/${item.closing}`).join(", ")}` : "",
      input.recentOpenings?.length ? wrapUntrustedContent("RECENT_OPENINGS_TO_AVOID", input.recentOpenings.join("\n")) : "",
      input.chosenHook ? `The editor chose this hook. Keep it unless it is unsupported by the analysis or contradicts it. If it is unsupported, return a corrected hook: ${input.chosenHook}` : "",
      input.chosenQuestion ? `The editor chose this question. Keep its meaning: ${input.chosenQuestion}` : "",
      input.suggestedQuestion ? `Suggested question, optional: ${input.suggestedQuestion}` : "",
      wrapUntrustedContent("ANALYSIS", input.riskSummary),
      'Return JSON: {"audience":"","angle":"","format":"","openingStyle":"","hook":"","exampleScenario":"","takeaway":"","closingStyle":"","discussionQuestion":"","requiredRegions":[],"chosenHookUnsupported":false}. Set chosenHookUnsupported to true only when replacing an unsupported hook chosen by the editor.',
    ]
      .filter(Boolean)
      .join("\n\n"),
    parse: (value) => strategyOutputSchema.parse(value),
  });

  const data = result.data;
  const format = formats.includes(data.format.trim()) ? data.format.trim() : formats[0];
  const opening = (OPENING_STYLES as readonly string[]).includes(data.openingStyle.trim()) ? data.openingStyle.trim() : "observation";
  let closing = (closings as string[]).includes(data.closingStyle.trim()) ? data.closingStyle.trim() : "takeaway";
  if (input.chosenQuestion) closing = "question";
  if (closing === "question" && !input.chosenQuestion && !data.discussionQuestion.trim()) closing = "takeaway";
  return {
    ...data,
    discussionQuestion: closing === "question" ? data.discussionQuestion.trim() : "",
    structure: { format, opening, closing } satisfies PostStructure,
  };
}
