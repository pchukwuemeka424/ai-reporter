import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { qualityOutputSchema } from "@/agents/schemas";
import { computeQualityTotal } from "@/lib/content/quality";
import type { QualityScores } from "@/types";

export async function runQualityAgent(input: {
  clientId: string;
  workflowRunId: string;
  platform: "facebook" | "linkedin";
  content: string;
  factCheckPassed: boolean;
  safetyPassed: boolean;
}): Promise<QualityScores & { notes: string }> {
  const result = await runTrackedAgent({
    agentName: "editorial-quality",
    role: "editorial",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: `Score ${input.platform} draft`,
    system: `${SAFETY_SYSTEM_RULES} Score the draft from 0 to 100 on each criterion. Do not inflate scores to force approval.`,
    user: [
      wrapUntrustedContent("DRAFT", input.content),
      `Fact check passed: ${input.factCheckPassed}`,
      `Safety passed: ${input.safetyPassed}`,
      "Return JSON with factualAccuracy, timeliness, engagement, originality, clarity, sourceQuality, notes.",
    ].join("\n\n"),
    parse: (value) => qualityOutputSchema.parse(value),
  });

  const scores = {
    factualAccuracy: clamp(result.data.factualAccuracy),
    timeliness: clamp(result.data.timeliness),
    engagement: clamp(result.data.engagement),
    originality: clamp(result.data.originality),
    clarity: clamp(result.data.clarity),
    sourceQuality: clamp(result.data.sourceQuality),
  };

  return {
    ...scores,
    total: computeQualityTotal(scores),
    notes: result.data.notes,
  };
}

function clamp(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}
