import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { verificationOutputSchema } from "@/agents/schemas";
import { hasCurrentReliableSource, verificationPassed } from "@/lib/verification/sources";
import { unsupportedFigures } from "@/lib/content/quality";
import { linkFactsToSources } from "@/services/topics/evidence.service";
import type { EvidenceRecord } from "@/types";

export async function runVerificationAgent(input: {
  clientId: string;
  workflowRunId: string;
  topicTitle: string;
  evidence: EvidenceRecord[];
  findingsSummary: string;
  /** Current events and vulnerabilities need a recent, reliable source. */
  breaking?: boolean;
}) {
  if (!verificationPassed(input.evidence)) {
    return {
      verified: false,
      confirmedFacts: [] as string[],
      citedEvidence: [] as EvidenceRecord[],
      evidenceNotes: "Verification failed because no usable evidence was retrieved.",
    };
  }

  if (input.breaking && !hasCurrentReliableSource(input.evidence)) {
    return {
      verified: false,
      confirmedFacts: [] as string[],
      citedEvidence: [] as EvidenceRecord[],
      evidenceNotes: "This is a current development, but no recent and reliable source supports it.",
    };
  }

  const result = await runTrackedAgent({
    agentName: "research-verification",
    role: "factChecking",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: `Verify assignment: ${input.topicTitle}`,
    system: `${SAFETY_SYSTEM_RULES} Separate confirmed facts from speculation. For every confirmed fact, list the refs of the sources that state it. Exclude rumour, invented incidents and unsupported statistics. Leave out facts about other subjects. Keep figures, dates and CVE identifiers exactly as written in the source.
The confirmed facts will support an analytical post. The title is a proposed angle, not a claim that every part must be proven. If the sources support a meaningful, relevant part of the subject, set verified to true and return the supported facts, including technical explanations, limitations and recommended practice. For an evergreen subject, do not require a documented incident or a statistic. For a current development, set verified to false unless a recent, reliable source confirms the core event. Otherwise set verified to false only when the sources are unrelated to the subject or too thin for a useful post.`,
    user: [
      `Assignment: ${input.topicTitle}`,
      `Type: ${input.breaking ? "current development" : "evergreen subject"}`,
      `Research summary: ${input.findingsSummary}`,
      wrapUntrustedContent("EVIDENCE", JSON.stringify(input.evidence, null, 2)),
      'Return JSON: {"verified":true,"confirmedFacts":[{"fact":"","sources":["S1"]}],"speculativeClaims":[],"conflicts":[],"excludedClaims":[],"evidenceNotes":""}',
    ].join("\n\n"),
    parse: (value) => verificationOutputSchema.parse(value),
  });

  const sourceText = input.evidence.map((item) => `${item.sourceTitle}\n${item.extractedText}`).join("\n");
  const checkable = result.data.confirmedFacts.filter((item) => unsupportedFigures(item.fact, sourceText).length === 0);
  const { facts, cited } = linkFactsToSources(checkable, input.evidence);
  const current = !input.breaking || hasCurrentReliableSource(cited);
  return {
    verified: result.data.verified && facts.length > 0 && current,
    confirmedFacts: facts,
    citedEvidence: cited,
    evidenceNotes: !current && facts.length > 0
      ? "No confirmed fact came from a recent, reliable source."
      : facts.length > 0 ? result.data.evidenceNotes : result.data.evidenceNotes || "No fact could be tied to a source.",
  };
}
