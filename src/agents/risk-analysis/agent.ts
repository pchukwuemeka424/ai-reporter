import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { riskOutputSchema } from "@/agents/schemas";

export async function runRiskAnalysisAgent(input: {
  clientId: string;
  workflowRunId: string;
  topicTitle: string;
  confirmedFacts: string[];
  audience?: string;
  pillarKey?: string;
}) {
  const result = await runTrackedAgent({
    agentName: "risk-analysis",
    role: "analysis",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: `Analyse risk: ${input.topicTitle}`,
    system: `${SAFETY_SYSTEM_RULES} Explain the attacker pattern at awareness level, then the impact on the supplied audience. Discuss school or child impact only when the pillar is schools-and-children or the audience is specifically parents, teachers, schools, or children. Otherwise return an empty string for schoolOrChildImpact. Write in plain, natural English. Say what a serious organisation should ask internally. No operational attack detail, phishing copy, or jailbreak recipes.`,
    user: [
      `Assignment: ${input.topicTitle}`,
      `Audience: ${input.audience || "business leaders"}`,
      `Pillar: ${input.pillarKey || "unspecified"}`,
      wrapUntrustedContent("CONFIRMED_FACTS", input.confirmedFacts.join("\n")),
      "Return JSON with technicalImpact, businessImpact, privacyImpact, organisationalRisk, consequences, prevention, mitigation, recommendedPractices, plainLanguageExplanation, schoolOrChildImpact, attackerPattern. prevention, mitigation, and recommendedPractices must be JSON arrays of strings.",
    ].join("\n\n"),
    parse: (value) => riskOutputSchema.parse(value),
  });
  return result.data;
}
