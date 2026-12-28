import { AgentRun } from "@/models/AgentRun";
import { completeJson } from "@/lib/llm/client";
import { estimateCostUsd } from "@/lib/llm/cost";
import { logger } from "@/lib/logging/logger";
import type { AgentName, LlmRole } from "@/types";
import type { LlmCompletionResult } from "@/lib/llm/types";
import { getWorkflowTrace, isAutomatedContext, traceStorage } from "@/lib/live/context";
import { recordLiveEvent, summarize } from "@/lib/live/events";
import { assertBudget, waitForAutomation } from "@/services/automation/control";
import { contextCost, createCostContext, withCostContext } from "@/services/costs/budget.service";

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
  const trace = traceStorage.getStore() ?? getWorkflowTrace(options.workflowRunId);
  const sender = trace?.current;
  const from = sender?.from ?? (trace?.workflowType === "content-revision" ? "editor" : "scheduler");
  const base = {
    clientId: options.clientId ? String(options.clientId) : undefined,
    workflowRunId: options.workflowRunId ? String(options.workflowRunId) : undefined,
    executionId,
    from,
    to: options.agentName,
    workflowType: trace?.workflowType,
    topic: trace?.topic,
    platform: trace?.platform,
  };

  await waitForAutomation(
    () => recordLiveEvent({ ...base, status: "paused", summary: `Paused before: ${options.task}` }),
  );
  await assertBudget();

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
    automated: isAutomatedContext(),
    costTracked: true,
  });
  await recordLiveEvent({
    ...base,
    status: "running",
    summary: sender?.summary ? `${options.task}. Received: ${sender.summary}` : options.task,
  });

  const costs = createCostContext(options.agentName, executionId);
  try {
    const result = await withCostContext(costs, () =>
      completeJson(options.role, options.system, options.user, options.parse, options.agentName),
    );
    const completedAt = new Date();
    const cost = costs.calls > 0 ? contextCost(costs) : estimateCostUsd(result.raw.model, result.raw.usage);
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
          estimatedCostUsd: cost,
          outputSummary: JSON.stringify(result.data).slice(0, 500),
        },
      },
    );
    const summary = summarize(result.data);
    if (trace) {
      trace.current = { from: options.agentName, summary };
      trace.shared.set(options.agentName, trace.current);
      if (trace.platform) trace.shared.set(`${trace.platform}:${options.agentName}`, trace.current);
    }
    await recordLiveEvent({
      ...base,
      status: "completed",
      summary,
      model: result.raw.model,
      durationMs: completedAt.getTime() - startedAt.getTime(),
      costUsd: cost,
    });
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
          estimatedCostUsd: contextCost(costs),
        },
        $inc: { retryCount: 1 },
        $push: { retryHistory: { at: completedAt, error: message } },
      },
    );
    await recordLiveEvent({
      ...base,
      status: "failed",
      summary: options.task,
      error: message,
      durationMs: completedAt.getTime() - startedAt.getTime(),
    });
    throw error;
  }
}
