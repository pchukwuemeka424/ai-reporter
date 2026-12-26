import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { riskOutputSchema } from "@/agents/schemas";

export async function runRiskAnalysisAgent(input: {
  clientId: string;
  workflowRunId: string;
  topicTitle: string;
  confirmedFacts: string[];
}) {
  const result = await runTrackedAgent({
    agentName: "risk-analysis",
    role: "analysis",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: `Analyse risk: ${input.topicTitle}`,
    system: `${SAFETY_SYSTEM_RULES} Explain implications for technical and non-technical readers without operational attack detail.`,
    user: [
      `Topic: ${input.topicTitle}`,
      wrapUntrustedContent("CONFIRMED_FACTS", input.confirmedFacts.join("\n")),
      'Return JSON with technicalImpact, businessImpact, privacyImpact, organisationalRisk, consequences, prevention, mitigation, recommendedPractices, plainLanguageExplanation.',
    ].join("\n\n"),
    parse: (value) => riskOutputSchema.parse(value),
  });
  return result.data;
}
