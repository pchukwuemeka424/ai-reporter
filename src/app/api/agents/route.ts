import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { getSettings, hasLiveLlmCredentials } from "@/services/settings/settings.service";
import { pingDatabase } from "@/lib/database/connection";
import { pingRedis } from "@/lib/redis/client";
import { readWorkerHeartbeat } from "@/lib/queue/heartbeat";
import { AgentRun } from "@/models/AgentRun";
import { ContentPillar } from "@/models/ContentPillar";
import { Topic } from "@/models/Topic";
import { WorkflowRun } from "@/models/WorkflowRun";
import { DEFAULT_AGENT_MODELS, DESK_AGENTS, RETIRED_PILLAR_KEYS } from "@/config/defaults";
import { isCveHeadline } from "@/lib/topics/scoring";
import type { AgentName } from "@/types";

const AGENTS = DESK_AGENTS.map((agent) => ({ key: agent.key, label: agent.label, idleTask: agent.idleTask }));

const STEPS = [
  { key: "topic", label: "Desk Assignment", agents: ["assignment-editor"] as AgentName[] },
  { key: "research", label: "Research & Verification", agents: ["desk-research", "research-verification"] as AgentName[] },
  { key: "risk", label: "Risk Analysis", agents: ["risk-analysis", "editorial-standards"] as AgentName[] },
  { key: "content", label: "Reporter Packages", agents: ["professional-desk", "natural-voice", "copy-editor"] as AgentName[] },
  { key: "review", label: "Fact-check & Safety", agents: ["fact-checker", "safety-compliance"] as AgentName[] },
  { key: "quality", label: "Quality Review", agents: ["editorial-quality"] as AgentName[] },
  { key: "telegram", label: "Telegram Delivery", agents: [] as AgentName[] },
];

function daysAgo(days: number) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

function progressFor(status?: string) {
  if (status === "completed") return 100;
  if (status === "running") return 55;
  if (status === "queued") return 8;
  return 0;
}

function stepState(
  index: number,
  workflow: { status?: string; currentStage?: string } | null,
  runs: Array<{ agentName: string; status: string }>,
) {
  if (!workflow) return "pending" as const;
  if (workflow.status === "completed") return "done" as const;
  const stage = workflow.currentStage ?? "";
  if (index === 0) {
    if (["topic-selection", "completed"].includes(stage) || stage.startsWith("generate:") || stage.startsWith("skipped:")) return "done" as const;
    if (workflow.status === "failed" && (stage === "research-ingestion" || !stage)) return "failed" as const;
    if (workflow.status === "running" || workflow.status === "queued") return "current" as const;
  }
  const step = STEPS[index];
  const related = runs.filter((run) => step.agents.includes(run.agentName as AgentName));
  if (related.some((run) => run.status === "failed" || run.status === "timeout")) return "failed" as const;
  if (related.length && related.every((run) => run.status === "completed") && related.length >= Math.max(step.agents.length, 1)) {
    return "done" as const;
  }
  if (related.some((run) => run.status === "running" || run.status === "queued") || (index === 3 && stage.startsWith("generate:"))) {
    return "current" as const;
  }
  if (index === 6 && workflow.status === "completed") return "done" as const;
  return "pending" as const;
}

export async function GET(request: Request) {
  return withClient(request, async (client) => {
    const clientId = String(client._id);
    const week = daysAgo(7);
    const previousWeek = daysAgo(14);
    const [runs, workflows, latestWorkflow, database, redis, heartbeat, settings] = await Promise.all([
      AgentRun.find({ clientId }).sort({ createdAt: -1 }).limit(200).lean(),
      WorkflowRun.find({ clientId }).sort({ createdAt: -1 }).limit(50).lean(),
      WorkflowRun.findOne({ clientId }).sort({ createdAt: -1 }).lean(),
      pingDatabase().catch(() => false),
      pingRedis().catch(() => false),
      readWorkerHeartbeat().catch(() => null),
      getSettings(),
    ]);

    const latestByAgent = new Map<string, (typeof runs)[number]>();
    for (const run of runs) {
      if (!latestByAgent.has(run.agentName)) latestByAgent.set(run.agentName, run);
    }

    const completedWorkflows = workflows.filter((item) => item.status === "completed" && item.startedAt && item.completedAt);
    const avgMs = completedWorkflows.length
      ? Math.round(
          completedWorkflows.reduce((sum, item) => sum + (new Date(item.completedAt!).getTime() - new Date(item.startedAt!).getTime()), 0) /
            completedWorkflows.length,
        )
      : 0;
    const recentCompleted = completedWorkflows.filter((item) => new Date(item.completedAt!) >= week);
    const previousCompleted = completedWorkflows.filter((item) => {
      const at = new Date(item.completedAt!);
      return at >= previousWeek && at < week;
    });
    const successDelta =
      previousCompleted.length === 0 ? null : Math.round(((recentCompleted.length - previousCompleted.length) / previousCompleted.length) * 100);

    const latestRuns = latestWorkflow
      ? runs.filter((run) => String(run.workflowRunId ?? "") === String(latestWorkflow._id))
      : [];
    const topics = latestWorkflow?.topicIds?.length
      ? await Topic.find({ _id: { $in: latestWorkflow.topicIds } }).select("title pillarKey").lean()
      : [];
    const pillars = await ContentPillar.find().lean();
    const pillarName = new Map(pillars.map((pillar) => [pillar.key, pillar.name]));

    const savedModels = (settings.llm?.agentModels ?? {}) as Record<string, string>;
    const agents = AGENTS.map((agent, index) => {
      const run = latestByAgent.get(agent.key);
      return {
        index: index + 1,
        key: agent.key,
        label: agent.label,
        task: run?.task || agent.idleTask,
        status: run?.status ?? "idle",
        progress: progressFor(run?.status),
        model: run?.model || savedModels[agent.key] || DEFAULT_AGENT_MODELS[agent.key] || "",
        tokens: run?.tokenUsage?.totalTokens ?? 0,
        durationMs: run?.durationMs ?? 0,
        error: run?.error,
        startedAt: run?.startedAt,
        completedAt: run?.completedAt,
        runId: run ? String(run._id) : "",
      };
    });

    const logs = [
      ...(latestWorkflow
        ? [
            {
              at: latestWorkflow.startedAt ?? latestWorkflow.createdAt,
              level: latestWorkflow.status === "failed" ? "error" : "info",
              message: `Workflow ${latestWorkflow.status}${latestWorkflow.currentStage ? ` · ${latestWorkflow.currentStage}` : ""}`,
            },
          ]
        : []),
      ...runs.slice(0, 40).map((run) => ({
        at: run.completedAt ?? run.startedAt ?? run.createdAt,
        level: run.status === "failed" || run.status === "timeout" ? "error" : run.status === "running" ? "warn" : "info",
        message:
          run.status === "failed" || run.status === "timeout"
            ? `${run.agentName} failed${run.error ? `: ${run.error}` : ""}`
            : `${run.agentName} ${run.status}${run.outputSummary ? ` · ${run.task}` : ` · ${run.task}`}`,
      })),
    ]
      .filter((item) => item.at)
      .sort((a, b) => new Date(b.at!).getTime() - new Date(a.at!).getTime())
      .slice(0, 20);

    const metrics = AGENTS.map((agent) => {
      const agentRuns = runs.filter((run) => run.agentName === agent.key);
      const completed = agentRuns.filter((run) => run.status === "completed");
      return {
        key: agent.key,
        label: agent.label,
        runs: agentRuns.length,
        successRate: agentRuns.length ? Math.round((completed.length / agentRuns.length) * 100) : 0,
        avgDurationMs: completed.length
          ? Math.round(completed.reduce((sum, run) => sum + (run.durationMs ?? 0), 0) / completed.length)
          : 0,
        tokens: agentRuns.reduce((sum, run) => sum + (run.tokenUsage?.totalTokens ?? 0), 0),
      };
    });

    return jsonOk({
      items: runs.slice(0, 30),
      stats: {
        totalAgents: AGENTS.length,
        successfulRuns: workflows.filter((item) => item.status === "completed").length,
        successfulDeltaPct: successDelta,
        runningNow: workflows.filter((item) => item.status === "running" || item.status === "queued").length,
        runningLabel:
          latestWorkflow?.status === "running"
            ? latestWorkflow.currentStage?.startsWith("generate:")
              ? "Content generation"
              : latestWorkflow.currentStage === "research-ingestion"
                ? "Research ingestion"
                : latestWorkflow.currentStage === "topic-selection"
                  ? "Topic discovery"
                  : latestWorkflow.currentStage || "Workflow"
            : "Idle",
        failedRuns: workflows.filter((item) => item.status === "failed" && new Date(item.createdAt) >= week).length,
        avgExecutionMs: avgMs,
      },
      workflow: latestWorkflow
        ? {
            id: String(latestWorkflow._id),
            executionId: latestWorkflow.executionId,
            type: latestWorkflow.type,
            status: latestWorkflow.status,
            currentStage: latestWorkflow.currentStage,
            startedAt: latestWorkflow.startedAt,
            completedAt: latestWorkflow.completedAt,
            error: latestWorkflow.error,
            topics: topics
              .filter((topic) => !RETIRED_PILLAR_KEYS.includes(topic.pillarKey) && !isCveHeadline(topic.title))
              .map((topic) => ({
                title: topic.title,
                pillarName: pillarName.get(topic.pillarKey) ?? topic.pillarKey,
              })),
            steps: (() => {
              const steps = STEPS.map((step, index) => ({
                ...step,
                state: stepState(index, latestWorkflow, latestRuns),
              }));
              if (latestWorkflow.status === "failed") {
                const open = steps.findIndex((step) => step.state !== "done");
                if (open >= 0) steps[open] = { ...steps[open], state: "failed" };
              }
              if (latestWorkflow.status === "running") {
                const open = steps.findIndex((step) => step.state === "pending" || step.state === "current");
                if (open >= 0 && steps[open].state === "pending") steps[open] = { ...steps[open], state: "current" };
              }
              return steps;
            })(),
          }
        : {
            id: "",
            executionId: "",
            type: "daily-content",
            status: "idle",
            currentStage: "",
            topics: [],
            steps: STEPS.map((step) => ({ ...step, state: "pending" as const })),
          },
      agents,
      history: runs.slice(0, 40).map((run) => ({
        id: String(run._id),
        agentName: run.agentName,
        label: AGENTS.find((agent) => agent.key === run.agentName)?.label ?? run.agentName,
        task: run.task,
        status: run.status,
        model: run.model,
        tokens: run.tokenUsage?.totalTokens ?? 0,
        durationMs: run.durationMs ?? 0,
        error: run.error,
        startedAt: run.startedAt,
        completedAt: run.completedAt,
      })),
      metrics,
      logs,
      health: {
        mongodb: Boolean(database),
        redis: Boolean(redis),
        aiProviders: await hasLiveLlmCredentials(),
        worker: Boolean(heartbeat),
      },
    });
  });
}
