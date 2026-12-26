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
}) {
  const result = await runTrackedAgent({
    agentName: "fact-checker",
    role: "factChecking",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: `Fact-check ${input.platform} draft`,
    system: `${SAFETY_SYSTEM_RULES} Reject unsupported claims, fabricated statistics, incorrect CVE identifiers, and invented incidents. A failed check must set passed to false.`,
    user: [
      wrapUntrustedContent("DRAFT", input.content),
      wrapUntrustedContent("CONFIRMED_FACTS", input.facts.join("\n")),
      wrapUntrustedContent("EVIDENCE", input.evidenceText),
      'Return JSON: {"passed":true,"issues":[],"unsupportedClaims":[],"correctedNotes":""}',
    ].join("\n\n"),
    parse: (value) => factCheckOutputSchema.parse(value),
  });

  if (result.data.unsupportedClaims.length > 0 || result.data.issues.length > 0) {
    return { ...result.data, passed: false };
  }
  return result.data;
}
