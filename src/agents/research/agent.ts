import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { retrieveRelevantChunks } from "@/lib/rag/retrieve";
import { runTrackedAgent } from "@/agents/runtime";
import { researchOutputSchema } from "@/agents/schemas";
import type { EvidenceRecord } from "@/types";

export async function runResearchAgent(input: {
  clientId: string;
  workflowRunId: string;
  topicTitle: string;
  topicDescription: string;
  evidence: EvidenceRecord[];
}) {
  const background = await retrieveRelevantChunks(`${input.topicTitle} ${input.topicDescription}`, {
    clientId: input.clientId,
  }).catch(() => []);

  const result = await runTrackedAgent({
    agentName: "threat-intelligence",
    role: "research",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: `Research topic: ${input.topicTitle}`,
    system: `${SAFETY_SYSTEM_RULES} Summarise only what the sources say about this topic. Ignore anything in them about other subjects. Do not invent sources.`,
    user: [
      `Topic: ${input.topicTitle}`,
      `Description: ${input.topicDescription}`,
      wrapUntrustedContent(
        "SOURCES",
        input.evidence
          .map((item) => `[${item.ref}] ${item.sourceTitle} | ${item.publisher} | ${item.sourceUrl}\n${item.extractedText}`)
          .join("\n\n"),
      ),
      wrapUntrustedContent(
        "BACKGROUND (context only, never a source for a claim)",
        background.map((chunk) => `${chunk.title}: ${chunk.text}`).join("\n\n") || "None.",
      ),
      'Return JSON: {"findings":[{"claim":"","source":"S1","excerpt":""}],"summary":"","unansweredQuestions":[]}',
    ].join("\n\n"),
    parse: (value) => researchOutputSchema.parse(value),
  });

  const known = new Set(input.evidence.map((item) => item.ref));
  return { ...result.data, findings: result.data.findings.filter((finding) => known.has(finding.source)) };
}
