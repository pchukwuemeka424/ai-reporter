import mongoose from "mongoose";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { UserError } from "@/lib/errors";
import { LiveEventModel } from "@/models/LiveEvent";
import { WorkflowRun } from "@/models/WorkflowRun";
import { AgentRun } from "@/models/AgentRun";
import { Topic } from "@/models/Topic";
import { serializeEvent } from "@/lib/live/events";
import type { LiveEvent } from "@/lib/live/types";

export async function GET(request: Request) {
  return withClient(
    request,
    async (client) => {
      const clientId = String(client._id);
      const params = new URL(request.url).searchParams;
      const requested = params.get("run");
      const flow = params.get("flow");
      if (requested && !mongoose.isValidObjectId(requested)) throw new UserError("Invalid workflow run", 400);
      const flowTypes: Record<string, string[]> = {
        daily: ["daily-content", "manual-rerun", "manual-topic"],
        revision: ["content-revision"],
        newsletter: ["newsletter"],
      };
      if (flow && !Object.hasOwn(flowTypes, flow)) throw new UserError("Invalid workflow diagram", 400);

      const runs = await WorkflowRun.find({ clientId })
        .sort({ createdAt: -1 })
        .limit(40)
        .select("type status startedAt completedAt currentStage topicIds error estimatedCostUsd createdAt")
        .lean();
      const topics = await Topic.find({ clientId, _id: { $in: runs.flatMap((run) => run.topicIds ?? []) } })
        .select("title")
        .lean();
      const titles = new Map(topics.map((topic) => [String(topic._id), topic.title]));

      let selected: string | undefined = requested ?? undefined;
      if (!selected && flow) {
        const types = flowTypes[flow];
        const latestRun = await WorkflowRun.findOne({ clientId, type: { $in: types } })
          .sort({ createdAt: -1, _id: -1 })
          .select("_id")
          .lean();
        if (latestRun) {
          selected = String(latestRun._id);
        } else {
          const latest = await LiveEventModel.findOne({
            clientId,
            workflowRunId: { $exists: true, $ne: null },
            workflowType: { $in: types },
          })
            .sort({ createdAt: -1, _id: -1 })
            .select("workflowRunId")
            .lean();
          selected = latest?.workflowRunId ? String(latest.workflowRunId) : undefined;
        }
      } else if (!selected) {
        const latest = await LiveEventModel.findOne({ clientId, workflowRunId: { $exists: true, $ne: null } })
          .sort({ createdAt: -1, _id: -1 })
          .select("workflowRunId")
          .lean();
        selected = latest?.workflowRunId ? String(latest.workflowRunId) : runs[0] ? String(runs[0]._id) : undefined;
      }

      let events: LiveEvent[] = [];
      let selectedType: string | undefined;
      if (selected) {
        const run = await WorkflowRun.findOne({ _id: selected, clientId }).select("type").lean();
        const docs = await LiveEventModel.find({ clientId, workflowRunId: selected })
          .sort({ createdAt: -1, _id: -1 })
          .limit(500)
          .lean();
        events = docs.reverse().map((doc) => serializeEvent(doc as unknown as Record<string, unknown>));
        selectedType = run?.type ?? events.find((event) => event.workflowType)?.workflowType;
        if (!run && docs.length === 0) throw new UserError("Workflow run not found", 404);

        if (events.length === 0 && run) {
          const agents = await AgentRun.find({ clientId, workflowRunId: selected }).sort({ createdAt: 1 }).limit(300).lean();
          let previous = "scheduler";
          events = agents.map((agent) => {
            const event: LiveEvent = {
              id: String(agent._id),
              clientId,
              workflowRunId: selected,
              executionId: agent.executionId,
              from: previous,
              to: agent.agentName,
              status:
                agent.status === "completed"
                  ? "completed"
                  : agent.status === "failed" || agent.status === "timeout"
                    ? "failed"
                    : "running",
              workflowType: run.type,
              summary: agent.outputSummary || agent.task,
              model: agent.model ?? undefined,
              durationMs: agent.durationMs ?? undefined,
              costUsd: agent.estimatedCostUsd ?? undefined,
              error: agent.error ?? undefined,
              createdAt: new Date(agent.createdAt).toISOString(),
            };
            previous = agent.agentName;
            return event;
          });
        }
      }

      return jsonOk({
        selected: selected ?? null,
        selectedType: selectedType ?? null,
        runs: runs.map((run) => ({
          id: String(run._id),
          type: run.type,
          status: run.status,
          startedAt: run.startedAt ?? run.createdAt,
          title: (run.topicIds ?? []).map((id: unknown) => titles.get(String(id))).filter(Boolean).join(", "),
          error: run.error ?? null,
        })),
        events,
      });
    },
    { limit: 120 },
  );
}
