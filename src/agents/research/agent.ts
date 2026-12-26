import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { retrieveRelevantChunks } from "@/lib/rag/retrieve";
import { ResearchSource } from "@/models/ResearchSource";
import { runTrackedAgent } from "@/agents/runtime";
import { researchOutputSchema } from "@/agents/schemas";
import type { EvidenceRecord } from "@/types";

export async function runResearchAgent(input: {
  workflowRunId: string;
  topicTitle: string;
  topicDescription: string;
  sourceUrls: string[];
}) {
  const sources = await ResearchSource.find({
    $or: [{ url: { $in: input.sourceUrls } }, { workflowRunId: input.workflowRunId }],
  })
    .sort({ retrievedAt: -1 })
    .limit(12)
    .lean();

  const retrieved = sources.filter((source) => source.extractedContent && source.extractedContent.length > 40);
  if (retrieved.length === 0) {
    throw new Error("Research agent cannot proceed without successfully retrieved sources");
  }

  const rag = await retrieveRelevantChunks(`${input.topicTitle} ${input.topicDescription}`).catch(() => []);
  const evidence: EvidenceRecord[] = retrieved.map((source) => ({
    sourceUrl: source.url,
    sourceTitle: source.title,
    publisher: source.publisher,
    publicationDate: source.publishedAt?.toISOString(),
    retrievalDate: source.retrievedAt.toISOString(),
    extractedText: source.extractedContent.slice(0, 2500),
    reliability: source.reliability,
    claimsSupported: [],
  }));

  const result = await runTrackedAgent({
    agentName: "threat-intelligence",
    role: "research",
    workflowRunId: input.workflowRunId,
    task: `Research topic: ${input.topicTitle}`,
    system: `${SAFETY_SYSTEM_RULES} Summarise only the retrieved evidence. Do not invent sources.`,
    user: [
      `Topic: ${input.topicTitle}`,
      `Description: ${input.topicDescription}`,
      wrapUntrustedContent(
        "SOURCES",
        evidence
          .map(
            (item) =>
              `${item.sourceTitle} | ${item.publisher} | ${item.sourceUrl}\n${item.extractedText}`,
          )
          .join("\n\n"),
      ),
      wrapUntrustedContent(
        "KNOWLEDGE_BASE",
        rag.map((chunk) => `${chunk.title}: ${chunk.text}`).join("\n\n") || "No knowledge base hits.",
      ),
      'Return JSON: {"findings":[{"claim":"","sourceUrl":"","sourceTitle":"","publisher":"","excerpt":""}],"summary":"","unansweredQuestions":[]}',
    ].join("\n\n"),
    parse: (value) => researchOutputSchema.parse(value),
  });

  const allowedUrls = new Set(evidence.map((item) => item.sourceUrl));
  const findings = result.data.findings.filter((finding) => allowedUrls.has(finding.sourceUrl));

  return {
    evidence,
    findings,
    summary: result.data.summary,
    unansweredQuestions: result.data.unansweredQuestions,
  };
}
