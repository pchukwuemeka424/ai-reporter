import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { strategyOutputSchema } from "@/agents/schemas";
import type { ClientProfile } from "@/types";

export async function runStrategyAgent(input: {
  clientId: string;
  workflowRunId: string;
  topicTitle: string;
  pillarKey: string;
  riskSummary: string;
  profile: ClientProfile;
}) {
  const result = await runTrackedAgent({
    agentName: "content-strategy",
    role: "editorial",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: `Choose editorial angle: ${input.topicTitle}`,
    system: `${SAFETY_SYSTEM_RULES} Choose a specific, timely editorial angle. Avoid generic cybersecurity definitions.`,
    user: [
      `Client: ${input.profile.name}`,
      `Topic: ${input.topicTitle}`,
      `Pillar: ${input.pillarKey}`,
      `Audience: ${input.profile.audience}`,
      `Regional relevance: ${input.profile.regionalRelevance}`,
      `Brand voice: ${input.profile.brandVoice}`,
      wrapUntrustedContent("RISK_SUMMARY", input.riskSummary),
      "Return JSON with audience, angle, timeliness, engagementOpportunity, originality, facebookSuitability, linkedinSuitability, discussionQuestion.",
    ].join("\n\n"),
    parse: (value) => strategyOutputSchema.parse(value),
  });
  return result.data;
}
