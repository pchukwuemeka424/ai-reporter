import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { factCheckOutputSchema } from "@/agents/schemas";

export async function runFactCheckAgent(input: {
  clientId: string;
  workflowRunId: string;
  content: string;
  facts: string[];
  evidenceText: string;
  callToAction?: string;
}) {
  const result = await runTrackedAgent({
    agentName: "fact-checker",
    role: "factChecking",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: "Fact-check post",
    system: `${SAFETY_SYSTEM_RULES} You are the fact checker. Reject fabricated or unsupported statistics, invented incidents, vulnerability details or CVE identifiers missing from the evidence, invented research findings or quotations, false statements about named organisations or products, invented client stories or personal anecdotes, and technically incorrect explanations. A failed check must set passed to false.
Accept without a citation: accurate explanations of established technical concepts and standard practice, reasoned analysis of implications, professional opinion, advice, questions to the reader, and the call to action. A natural general or conditional example, such as "When a team connects an assistant to a shared drive..." or "If an attacker obtains a session token...", is an illustration and not a claim. Still reject an illustration that names a real victim, includes an invented statistic, or is presented as a real event.
A plain-language rewording of a confirmed fact is supported. Naming a vendor, product or standard is acceptable when what is said about it is accurate. Do not require the draft to cite sources.
A question that asks about the reader's own experience or team makes no claim about the author. Whether a post ends with a question is an editorial choice and never a factual issue.
List in issues only problems that must be fixed before publishing, each as one sentence that quotes the words and says what is wrong. Do not list supported claims or matters of style. If nothing needs fixing, return empty lists.`,
    user: [
      wrapUntrustedContent("DRAFT", input.content),
      wrapUntrustedContent("CONFIRMED_FACTS", input.facts.join("\n")),
      wrapUntrustedContent("EVIDENCE", input.evidenceText),
      input.callToAction ? wrapUntrustedContent("CALL_TO_ACTION", input.callToAction) : "",
      'Return JSON: {"passed":true,"issues":[],"unsupportedClaims":[],"correctedNotes":""}. issues and unsupportedClaims are arrays of plain strings.',
    ]
      .filter(Boolean)
      .join("\n\n"),
    parse: (value) => factCheckOutputSchema.parse(value),
  });

  if (result.data.unsupportedClaims.length > 0 || result.data.issues.length > 0) {
    return { ...result.data, passed: false };
  }
  return result.data;
}
