import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { strategyOutputSchema } from "@/agents/schemas";
import { describeBrandVoice, spellingRule } from "@/lib/content/editorial";
import type { ClientProfile } from "@/types";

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
}) {
  const result = await runTrackedAgent({
    agentName: "editorial-standards",
    role: "editorial",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: `Set editorial standards: ${input.topicTitle}`,
    system: `${SAFETY_SYSTEM_RULES} Plan a social post that people stop for and reply to. Set these things.
Audience: choose one primary group of readers from the supplied audience, based on this assignment.
Angle: one specific public-interest point, not a definition of cybersecurity or a news recap.
Hook: one complete, natural opening sentence, usually 20 words or fewer. It must be true and must not exaggerate.
Example scenario: one or two sentences describing an ordinary, clearly hypothetical situation that shows the risk to the primary audience. Do not name a country, city, real organisation, or person, and do not include statistics.
Discussion question: one simple question readers can answer from their own experience. Ask only one thing. Avoid yes or no questions.
The hook, example, and question must refer to a consistent situation and address the same audience.
Also plan separate versions for LinkedIn and Facebook. LinkedIn should address the workplace decisions of the chosen audience. Facebook should use everyday language and a situation relevant to that audience or, if the topic suits it, to everyday users. Each platform version must itself stay focused on one audience and remain faithful to the assignment's subject.
Use grammatically correct, natural English throughout.
Do not name a country or organisation. Do not use dashes as punctuation.`,
    user: [
      `Desk: ${input.profile.name}`,
      `Assignment: ${input.topicTitle}`,
      `Pillar: ${input.pillarKey}`,
      `Audience: ${input.profile.audience}`,
      `Brand voice: ${describeBrandVoice(input.profile.brandVoice)}`,
      spellingRule(input.profile),
      input.chosenHook ? `The editor chose this hook. Keep it unless it is unsupported by the analysis or contradicts it. If it is unsupported, return a corrected hook: ${input.chosenHook}` : "",
      input.chosenQuestion ? `The editor chose this question. Keep its meaning: ${input.chosenQuestion}` : "",
      input.suggestedQuestion ? `Suggested question: ${input.suggestedQuestion}` : "",
      wrapUntrustedContent("RISK_SUMMARY", input.riskSummary),
      'Return JSON with string fields audience, angle, timeliness, engagementOpportunity, originality, facebookSuitability, linkedinSuitability, discussionQuestion, hook, exampleScenario. facebookSuitability and linkedinSuitability must be short written notes, not booleans. If the editor chose a hook that is unsupported, set chosenHookUnsupported to true and write a supported replacement in hook; otherwise set it to false. Also return linkedinPlan and facebookPlan, each an object: {"audience":"","hook":"","exampleScenario":"","discussionQuestion":""}.',
    ]
      .filter(Boolean)
      .join("\n\n"),
    parse: (value) => strategyOutputSchema.parse(value),
  });
  return result.data;
}
