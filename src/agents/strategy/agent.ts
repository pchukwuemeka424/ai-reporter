import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { strategyOutputSchema } from "@/agents/schemas";
import { getSettings } from "@/services/settings/settings.service";

export async function runStrategyAgent(input: {
  workflowRunId: string;
  topicTitle: string;
  pillarKey: string;
  riskSummary: string;
}) {
  const settings = await getSettings();
  const result = await runTrackedAgent({
    agentName: "content-strategy",
    role: "editorial",
    workflowRunId: input.workflowRunId,
    task: `Choose editorial angle: ${input.topicTitle}`,
    system: `${SAFETY_SYSTEM_RULES} Choose a specific, timely editorial angle. Avoid generic cybersecurity definitions.`,
    user: [
      `Topic: ${input.topicTitle}`,
      `Pillar: ${input.pillarKey}`,
      `Audience setting: ${settings.audience}`,
      `Regional relevance: ${settings.regionalRelevance}`,
      wrapUntrustedContent("RISK_SUMMARY", input.riskSummary),
      "Return JSON with audience, angle, timeliness, engagementOpportunity, originality, facebookSuitability, linkedinSuitability, discussionQuestion.",
    ].join("\n\n"),
    parse: (value) => strategyOutputSchema.parse(value),
  });
  return result.data;
}
