import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { factCheckOutputSchema } from "@/agents/schemas";

export async function runFactCheckAgent(input: {
  clientId: string;
  workflowRunId: string;
  platform: "facebook" | "linkedin";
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
    task: `Fact-check ${input.platform} draft`,
    system: `${SAFETY_SYSTEM_RULES} Reject unsupported claims, fabricated statistics, invented incidents, and generic scare lines. A failed check must set passed to false. A scenario that is clearly hypothetical, for example one introduced with "Picture", "Imagine", "Suppose", "Consider a situation in which", or a conditional "If a clerk receives a call...", is an illustration and not a claim, so do not list it as an issue. Still reject it if it names a real victim, includes a statistic, or is written as something that happened. Opinions, advice, questions to the reader, and the call to action are not factual claims. A plain-language rewording of a confirmed fact is supported. The post is not allowed to name sources, so never reject a supported statement because it lacks an attribution in the post. Do not require the draft to cite sources.
List in issues only problems that must be fixed before publishing, each as one sentence that quotes the words and says what is wrong. Do not list claims that are supported. If nothing needs fixing, return empty lists. A country name or a named organisation in the draft is an issue.`,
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
