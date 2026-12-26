import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { safetyOutputSchema } from "@/agents/schemas";

const DANGEROUS_PATTERNS = [
  /step[- ]by[- ]step exploit/i,
  /payload\s*[:=]/i,
  /how to (hack|exploit|bypass authentication)/i,
  /child sexual/i,
];

export async function runSafetyAgent(input: {
  clientId: string;
  workflowRunId: string;
  platform: "facebook" | "linkedin";
  content: string;
}) {
  if (DANGEROUS_PATTERNS.some((pattern) => pattern.test(input.content))) {
    return {
      passed: false,
      issues: ["Deterministic safety filter blocked operational or exploitative content"],
      requiredEdits: ["Remove operational attack detail and exploitative material"],
    };
  }

  const result = await runTrackedAgent({
    agentName: "safety-compliance",
    role: "editorial",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: `Safety review ${input.platform} draft`,
    system: `${SAFETY_SYSTEM_RULES} Fail the review if the draft contains dangerous operational instructions, private data, victim-blaming, defamation, sensationalism, or child exploitation material.`,
    user: [
      wrapUntrustedContent("DRAFT", input.content),
      'Return JSON: {"passed":true,"issues":[],"requiredEdits":[]}',
    ].join("\n\n"),
    parse: (value) => safetyOutputSchema.parse(value),
  });

  if (result.data.issues.length > 0) {
    return { ...result.data, passed: false };
  }
  return result.data;
}
