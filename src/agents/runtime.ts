import { AgentRun } from "@/models/AgentRun";
import { completeJson } from "@/lib/llm/client";
import { estimateCostUsd } from "@/lib/llm/cost";
import { logger } from "@/lib/logging/logger";
import type { AgentName, LlmRole } from "@/types";
import type { LlmCompletionResult } from "@/lib/llm/types";

export async function runTrackedAgent<T>(options: {
  agentName: AgentName;
  role: LlmRole;
  clientId?: string;
  workflowRunId?: string;
  task: string;
  system: string;
  user: string;
  parse: (value: unknown) => T;
}): Promise<{ data: T; raw: LlmCompletionResult }> {
  const executionId = crypto.randomUUID();
  const startedAt = new Date();
  await AgentRun.create({
    clientId: options.clientId,
    agentName: options.agentName,
    executionId,
    workflowRunId: options.workflowRunId,
    task: options.task,
    status: "running",
    startedAt,
    inputSummary: options.task,
  });

  try {
    const result = await completeJson(options.role, options.system, options.user, options.parse);
    const completedAt = new Date();
    await AgentRun.updateOne(
      { executionId },
      {
        $set: {
          status: "completed",
          completedAt,
          durationMs: completedAt.getTime() - startedAt.getTime(),
          model: result.raw.model,
          provider: result.raw.provider,
          tokenUsage: result.raw.usage,
          estimatedCostUsd: estimateCostUsd(result.raw.model, result.raw.usage),
          outputSummary: JSON.stringify(result.data).slice(0, 500),
        },
      },
    );
    return result;
  } catch (error) {
    const completedAt = new Date();
    const message = error instanceof Error ? error.message : "Agent failed";
    logger.error({ err: error, agent: options.agentName, executionId }, "Agent execution failed");
    await AgentRun.updateOne(
      { executionId },
      {
        $set: {
          status: message.toLowerCase().includes("abort") ? "timeout" : "failed",
          completedAt,
          durationMs: completedAt.getTime() - startedAt.getTime(),
          error: message,
        },
        $inc: { retryCount: 1 },
        $push: { retryHistory: { at: completedAt, error: message } },
      },
    );
    throw error;
  }
}
