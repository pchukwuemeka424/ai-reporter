import { connectDatabase } from "@/lib/database/connection";
import { AgentRun } from "@/models/AgentRun";
import { WorkflowRun } from "@/models/WorkflowRun";

export async function recordWorkflowCost(workflowRunId: string): Promise<number> {
  await connectDatabase();
  const runs = await AgentRun.find({ workflowRunId }).select("estimatedCostUsd").lean();
  const total = runs.reduce((sum, run) => sum + (run.estimatedCostUsd ?? 0), 0);
  await WorkflowRun.updateOne({ _id: workflowRunId }, { $set: { estimatedCostUsd: total } });
  return total;
}

export async function clientCostBetween(clientId: string, start: Date, end: Date): Promise<number> {
  await connectDatabase();
  const runs = await AgentRun.find({
    clientId,
    createdAt: { $gte: start, $lt: end },
  })
    .select("estimatedCostUsd")
    .lean();
  return runs.reduce((sum, run) => sum + (run.estimatedCostUsd ?? 0), 0);
}
