import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { verificationOutputSchema } from "@/agents/schemas";
import { verificationPassed } from "@/lib/verification/sources";
import type { EvidenceRecord } from "@/types";

export async function runVerificationAgent(input: {
  workflowRunId: string;
  topicTitle: string;
  evidence: EvidenceRecord[];
  findingsSummary: string;
}) {
  if (!verificationPassed(input.evidence)) {
    return {
      verified: false,
      confirmedFacts: [],
      speculativeClaims: [],
      conflicts: [],
      excludedClaims: ["Insufficient retrieved evidence"],
      evidenceNotes: "Verification failed because no usable evidence was retrieved.",
    };
  }

  const result = await runTrackedAgent({
    agentName: "research-verification",
    role: "factChecking",
    workflowRunId: input.workflowRunId,
    task: `Verify topic: ${input.topicTitle}`,
    system: `${SAFETY_SYSTEM_RULES} Separate confirmed facts from speculation. If evidence is weak, set verified to false.`,
    user: [
      `Topic: ${input.topicTitle}`,
      `Research summary: ${input.findingsSummary}`,
      wrapUntrustedContent("EVIDENCE", JSON.stringify(input.evidence, null, 2)),
      'Return JSON: {"verified":true,"confirmedFacts":[],"speculativeClaims":[],"conflicts":[],"excludedClaims":[],"evidenceNotes":""}',
    ].join("\n\n"),
    parse: (value) => verificationOutputSchema.parse(value),
  });

  if (result.data.confirmedFacts.length === 0) {
    return { ...result.data, verified: false };
  }

  return result.data;
}
