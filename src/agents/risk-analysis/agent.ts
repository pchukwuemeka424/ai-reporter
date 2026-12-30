import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { riskOutputSchema } from "@/agents/schemas";
import type { ClientProfile } from "@/types";

export async function runRiskAnalysisAgent(input: {
  clientId: string;
  workflowRunId: string;
  topicTitle: string;
  confirmedFacts: string[];
  audience?: string;
  pillarKey?: string;
  technicalDepth?: ClientProfile["technicalDepth"];
}) {
  const result = await runTrackedAgent({
    agentName: "risk-analysis",
    role: "analysis",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: `Analyse: ${input.topicTitle}`,
    system: `${SAFETY_SYSTEM_RULES} You are the analyst. Produce a concise, expert analysis of this one subject.
mechanism: how it actually works, technically or operationally.
whyItMatters: the consequence a decision-maker or practitioner should care about.
businessImpact, risks, opportunities, tradeOffs, implementationChallenges: cover each only where it genuinely applies, otherwise return an empty string. Be concrete about what makes this hard in practice.
keyInsight: the single most useful, non-obvious point an experienced consultant would make.
recommendedPractices: two to four specific actions.
Reason from the confirmed facts and established knowledge. Do not introduce new statistics, incidents, named victims or research findings. No operational attack detail.`,
    user: [
      `Subject: ${input.topicTitle}`,
      `Audience: ${input.audience || "professionals and technology users"}`,
      `Category: ${input.pillarKey || "unspecified"}`,
      `Technical depth: ${input.technicalDepth || "balanced"}`,
      wrapUntrustedContent("CONFIRMED_FACTS", input.confirmedFacts.join("\n")),
      "Return JSON with string fields mechanism, whyItMatters, businessImpact, risks, opportunities, tradeOffs, implementationChallenges, keyInsight, and recommendedPractices as an array of strings.",
    ].join("\n\n"),
    parse: (value) => riskOutputSchema.parse(value),
  });
  return result.data;
}
