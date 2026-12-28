import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { verificationOutputSchema } from "@/agents/schemas";
import { verificationPassed } from "@/lib/verification/sources";
import { linkFactsToSources } from "@/services/topics/evidence.service";
import type { EvidenceRecord } from "@/types";

export async function runVerificationAgent(input: {
  clientId: string;
  workflowRunId: string;
  topicTitle: string;
  evidence: EvidenceRecord[];
  findingsSummary: string;
}) {
  if (!verificationPassed(input.evidence)) {
    return {
      verified: false,
      confirmedFacts: [] as string[],
      citedEvidence: [] as EvidenceRecord[],
      evidenceNotes: "Verification failed because no usable evidence was retrieved.",
    };
  }

  const result = await runTrackedAgent({
    agentName: "research-verification",
    role: "factChecking",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: `Verify assignment: ${input.topicTitle}`,
    system: `${SAFETY_SYSTEM_RULES} Separate confirmed facts from speculation. For every confirmed fact, list the refs of the sources that state it. Kill rumour, invented incidents, and unsupported statistics. Leave out facts about other topics. If evidence is weak, set verified to false.
The confirmed facts will be used for a short public-awareness social post. The assignment title and description are a proposed angle, not claims that every part must be proven. If the sources support a meaningful, relevant part of the topic, set verified to true and return only the supported facts, worded with the same limits as the sources. The writer will narrow the post to those facts. Do not require a documented incident, a statistic, or proof of every detail in the title. Include relevant preventive advice when a source supports it. Set verified to false only when the sources are unrelated to the topic or do not provide enough reliable facts for a useful post.`,
    user: [
      `Assignment: ${input.topicTitle}`,
      `Research summary: ${input.findingsSummary}`,
      wrapUntrustedContent("EVIDENCE", JSON.stringify(input.evidence, null, 2)),
      'Return JSON: {"verified":true,"confirmedFacts":[{"fact":"","sources":["S1"]}],"speculativeClaims":[],"conflicts":[],"excludedClaims":[],"evidenceNotes":""}',
    ].join("\n\n"),
    parse: (value) => verificationOutputSchema.parse(value),
  });

  const { facts, cited } = linkFactsToSources(result.data.confirmedFacts, input.evidence);
  return {
    verified: result.data.verified && facts.length > 0,
    confirmedFacts: facts,
    citedEvidence: cited,
    evidenceNotes:
      facts.length > 0 ? result.data.evidenceNotes : result.data.evidenceNotes || "No fact could be tied to a source.",
  };
}
