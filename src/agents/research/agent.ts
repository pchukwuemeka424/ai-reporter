import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { retrieveRelevantChunks } from "@/lib/rag/retrieve";
import { runTrackedAgent } from "@/agents/runtime";
import { isCostLimitError } from "@/lib/llm/budget-error";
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
  }).catch((error: unknown) => {
    if (isCostLimitError(error)) throw error;
    return [];
  });

  const result = await runTrackedAgent({
    agentName: "desk-research",
    role: "research",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: `Research assignment: ${input.topicTitle}`,
    system: `${SAFETY_SYSTEM_RULES} Gather only evidence that serves this assignment. Separate what sources actually say from what a reporter still cannot claim. Do not invent sources. Do not turn the assignment into a CVE recap. Collect relevant supported facts even if they support only part of the proposed angle, and preserve any limits or qualifications in the sources.`,
    user: [
      `Assignment: ${input.topicTitle}`,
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
