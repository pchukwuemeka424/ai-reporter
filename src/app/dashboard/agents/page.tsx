"use client";

import { queuedMessage, type QueuedJob } from "@/components/dashboard/generate-post";
import { fallbackPolling } from "@/components/dashboard/live-context";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { format, formatDistanceToNow } from "date-fns";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Cpu,
  Layers3,
  MoreHorizontal,
  Play,
  RefreshCw,
  Shield,
  Sparkles,
  Zap,
} from "lucide-react";
import { apiGet, apiSend } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorNote, LoadingNote, SuccessNote, useAction } from "@/components/ui/feedback";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";

type MonitorTab = "live" | "history" | "metrics";

interface AgentRow {
  index: number;
  key: string;
  label: string;
  task: string;
  status: string;
  progress: number;
  model: string;
  tokens: number;
  durationMs: number;
  error?: string;
  startedAt?: string;
  completedAt?: string;
  runId: string;
}

interface AgentsPayload {
  stats: {
    totalAgents: number;
    successfulRuns: number;
    successfulDeltaPct: number | null;
    runningNow: number;
    runningLabel: string;
    failedRuns: number;
    avgExecutionMs: number;
  };
  workflow: {
    id: string;
    executionId: string;
    type: string;
    status: string;
    currentStage?: string;
    startedAt?: string;
    completedAt?: string;
    error?: string;
    topics: Array<{ title: string; pillarName: string }>;
    steps: Array<{ key: string; label: string; state: "done" | "current" | "pending" | "failed" }>;
  };
  agents: AgentRow[];
  history: Array<{
    id: string;
    agentName: string;
    label: string;
    task: string;
    status: string;
    model?: string;
    tokens: number;
    durationMs: number;
    error?: string;
    startedAt?: string;
    completedAt?: string;
  }>;
  metrics: Array<{ key: string; label: string; runs: number; successRate: number; avgDurationMs: number; tokens: number }>;
  logs: Array<{ at: string; level: string; message: string }>;
  health: { mongodb: boolean; redis: boolean; aiProviders: boolean; worker: boolean };
}

function formatDuration(ms: number) {
  if (!ms) return "—";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remain = seconds % 60;
  return remain ? `${minutes}m ${remain}s` : `${minutes} min`;
}

function StatusPill({ status }: { status: string }) {
  if (status === "completed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
        <CheckCircle2 className="size-3" />
        Completed
      </span>
    );
  }
  if (status === "running" || status === "queued") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#e8f1ff] px-2 py-0.5 text-[11px] font-medium text-[#1d4ed8]">
        <RefreshCw className="size-3 animate-spin" />
        {status === "queued" ? "Queued" : "Running"}
      </span>
    );
  }
  if (status === "failed" || status === "timeout") {
    return <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700">Failed</span>;
  }
  return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">Idle</span>;
}

function HealthDot({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return (
    <div className="flex flex-col items-center gap-1 text-center">
      <span className={cn("flex size-8 items-center justify-center rounded-full", ok ? "bg-emerald-50 text-emerald-600" : "bg-red-50 text-red-600")}>
        {ok ? <CheckCircle2 className="size-4" /> : <AlertTriangle className="size-4" />}
      </span>
      <div className="text-[11px] font-medium text-[#10284a] dark:text-white">{label}</div>
      <div className={cn("text-[10px]", ok ? "text-emerald-600" : "text-red-600")}>{detail}</div>
    </div>
  );
}

export default function AgentsPage() {
  const { clientId } = useClient();
  const hydrated = useHydrated();
  const action = useAction();
  const [tab, setTab] = useState<MonitorTab>("live");
  const [agentFilter, setAgentFilter] = useState("all");
  const [detail, setDetail] = useState<AgentRow | null>(null);
  const [logsOpen, setLogsOpen] = useState(false);
  const query = useQuery({
    queryKey: ["agents", clientId],
    enabled: Boolean(clientId),
    refetchInterval: () => fallbackPolling(8000),
    queryFn: () => apiGet<AgentsPayload>(withClientId("/api/agents", clientId)),
  });

  const stats = query.data?.stats;
  const workflow = query.data?.workflow;
  const agents = useMemo(
    () => (query.data?.agents ?? []).filter((agent) => agentFilter === "all" || agent.key === agentFilter),
    [agentFilter, query.data?.agents],
  );
  const history = useMemo(
    () => (query.data?.history ?? []).filter((item) => agentFilter === "all" || item.agentName === agentFilter),
    [agentFilter, query.data?.history],
  );

  function refresh() {
    void query.refetch();
  }

  function runWorkflow() {
    void action.run("run", async () => {
      const job = await apiSend<QueuedJob>(withClientId("/api/jobs", clientId), "POST");
      await query.refetch();
      return query.data?.health.worker
        ? queuedMessage(job)
        : `Queued for ${job.date}. The worker is offline, so the run will start when the worker is available.`;
    });
  }

  const successHint =
    stats?.successfulDeltaPct == null
      ? "Completed workflows"
      : `${stats.successfulDeltaPct > 0 ? "↑" : stats.successfulDeltaPct < 0 ? "↓" : "→"} ${Math.abs(stats.successfulDeltaPct)}% vs last 7 days`;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#10284a] dark:text-white">Agent Monitor</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Real-time status, performance, and execution history of your multi-agent content workflow.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/dashboard/costs"
            className="inline-flex h-9 items-center rounded-full border px-4 text-sm font-medium hover:bg-muted"
          >
            Cost Limits
          </Link>
          <Button variant="outline" className="h-9 rounded-full px-4" disabled={!clientId || query.isFetching} onClick={refresh}>
            <RefreshCw className={cn("size-4", query.isFetching && "animate-spin")} />
            Refresh
          </Button>
          <Button className="h-9 rounded-full bg-[#10284a] px-4 text-white hover:bg-[#0c1f3a]" disabled={!clientId || action.pending !== null} onClick={runWorkflow}>
            <Play className="size-4" />
            {action.pending === "run" ? "Queuing…" : "Run Workflow Now"}
          </Button>
        </div>
      </div>

      <ErrorNote error={query.error ?? action.error} />
      <SuccessNote message={action.message} />
      {clientId && query.isPending ? <LoadingNote label="Loading agent monitor…" /> : null}

      <div className="grid gap-3 sm:grid-cols-2 @3xl/main:grid-cols-5">
        {[
          { label: "Total Agents", value: stats?.totalAgents ?? "—", hint: "Active in workflow", icon: Layers3, tone: "bg-[#e8f1ff] text-[#2563eb]" },
          { label: "Successful Runs", value: stats?.successfulRuns ?? "—", hint: successHint, icon: CheckCircle2, tone: "bg-[#e9f9ef] text-[#16a34a]" },
          { label: "Running Now", value: stats?.runningNow ?? "—", hint: stats?.runningLabel ?? "Idle", icon: Clock3, tone: "bg-[#e8f1ff] text-[#2563eb]" },
          { label: "Failed Runs", value: stats?.failedRuns ?? "—", hint: "Last 7 days", icon: AlertTriangle, tone: "bg-[#fff4e8] text-[#ea580c]" },
          { label: "Avg. Execution Time", value: stats ? formatDuration(stats.avgExecutionMs) : "—", hint: "Completed workflows", icon: Zap, tone: "bg-[#f3eefe] text-[#7c3aed]" },
        ].map((card) => (
          <div key={card.label} className="flex items-center gap-3 rounded-2xl border border-[#e7eef6] bg-white px-3 py-3 shadow-xs dark:border-border dark:bg-card">
            <div className={cn("flex size-10 items-center justify-center rounded-xl", card.tone)}>
              <card.icon className="size-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs text-muted-foreground">{card.label}</div>
              <div className="text-2xl leading-none font-semibold tabular-nums text-[#10284a] dark:text-white">{card.value}</div>
              <div className="mt-1 truncate text-[11px] text-emerald-600">{card.hint}</div>
            </div>
          </div>
        ))}
      </div>

      <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#10284a] dark:text-white">
            <Sparkles className="size-4 text-[#2563eb]" />
            Today&apos;s Workflow
            {workflow?.executionId ? <span className="font-normal text-muted-foreground">(Run #{workflow.executionId.slice(0, 8)})</span> : null}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className={cn("rounded-full px-2 py-0.5 font-medium", workflow?.status === "running" ? "bg-[#e8f1ff] text-[#1d4ed8]" : workflow?.status === "failed" ? "bg-red-50 text-red-700" : workflow?.status === "completed" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500")}>
              {workflow?.status === "idle" || !workflow ? "Not started" : workflow.status}
            </span>
            {hydrated && workflow?.startedAt ? <span>Started: {format(new Date(workflow.startedAt), "HH:mm")}</span> : null}
            {hydrated && workflow?.startedAt ? (
              <span>
                Elapsed: {formatDistanceToNow(new Date(workflow.startedAt), { includeSeconds: true })}
              </span>
            ) : null}
          </div>
        </div>
        <ol className="grid gap-3 @3xl/main:grid-cols-7">
          {(workflow?.steps ?? []).map((step, index) => (
            <li key={step.key} className="flex items-start gap-2 @3xl/main:flex-col @3xl/main:items-center @3xl/main:text-center">
              <div className="flex items-center @3xl/main:w-full">
                {index > 0 ? <span className="mx-1 hidden h-px flex-1 bg-slate-200 @3xl/main:block" /> : <span className="mx-1 hidden flex-1 @3xl/main:block" />}
                <span
                  className={cn(
                    "flex size-7 items-center justify-center rounded-full border text-[11px] font-semibold",
                    step.state === "done" && "border-emerald-500 bg-emerald-500 text-white",
                    step.state === "current" && "border-[#2563eb] bg-[#2563eb] text-white",
                    step.state === "failed" && "border-red-500 bg-red-500 text-white",
                    step.state === "pending" && "border-slate-300 bg-white text-slate-400",
                  )}
                >
                  {step.state === "done" ? "✓" : index + 1}
                </span>
                {index < (workflow?.steps.length ?? 0) - 1 ? <span className="mx-1 hidden h-px flex-1 bg-slate-200 @3xl/main:block" /> : <span className="mx-1 hidden flex-1 @3xl/main:block" />}
              </div>
              <div>
                <div className="text-xs font-medium text-[#10284a] dark:text-white">{step.label}</div>
                <div className="text-[11px] text-muted-foreground">
                  {step.state === "done" ? "Completed" : step.state === "current" ? "In progress" : step.state === "failed" ? "Failed" : "Waiting"}
                </div>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <div className="grid gap-4 @4xl/main:grid-cols-[minmax(0,1fr)_280px]">
        <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-[#10284a] dark:text-white">Agents</div>
              <div className="text-xs text-muted-foreground">Runtime status and performance for each specialised agent.</div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <NativeSelect value={agentFilter} onChange={(event) => setAgentFilter(event.target.value)} aria-label="Filter agents">
                <option value="all">All Agents</option>
                {(query.data?.agents ?? []).map((agent) => (
                  <option key={agent.key} value={agent.key}>
                    {agent.label}
                  </option>
                ))}
              </NativeSelect>
              <div className="flex rounded-full bg-[#f4f7fb] p-0.5">
                {(["live", "history", "metrics"] as const).map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setTab(item)}
                    className={cn("rounded-full px-3 py-1 text-xs font-medium capitalize", tab === item ? "bg-[#10284a] text-white" : "text-slate-600")}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {tab === "live" ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>#</TableHead>
                  <TableHead>Agent</TableHead>
                  <TableHead>Current Task</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Progress</TableHead>
                  <TableHead>Model</TableHead>
                  <TableHead>Tokens</TableHead>
                  <TableHead>Duration</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {agents.map((agent) => (
                  <TableRow key={agent.key}>
                    <TableCell className="text-muted-foreground">{String(agent.index).padStart(2, "0")}</TableCell>
                    <TableCell className="font-medium text-[#10284a] dark:text-white">{agent.label}</TableCell>
                    <TableCell className="max-w-[220px] whitespace-normal text-muted-foreground">{agent.task}</TableCell>
                    <TableCell>
                      <StatusPill status={agent.status} />
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={cn("h-full rounded-full", agent.status === "failed" ? "bg-red-500" : "bg-emerald-500")}
                            style={{ width: `${agent.status === "running" ? 50 : agent.progress}%` }}
                          />
                        </div>
                        <span className="text-[11px] text-muted-foreground">{agent.status === "running" ? "Live" : `${agent.progress}%`}</span>
                      </div>
                    </TableCell>
                    <TableCell>{agent.model || "—"}</TableCell>
                    <TableCell>{agent.tokens ? agent.tokens.toLocaleString() : "—"}</TableCell>
                    <TableCell>{formatDuration(agent.durationMs)}</TableCell>
                    <TableCell className="text-right">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${agent.label}`}>
                            <MoreHorizontal className="size-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => setDetail(agent)}>View details</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : null}

          {tab === "history" ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Agent</TableHead>
                  <TableHead>Task</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Model</TableHead>
                  <TableHead>Tokens</TableHead>
                  <TableHead>Duration</TableHead>
                  <TableHead>Started</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-medium">{item.label}</TableCell>
                    <TableCell className="max-w-[240px] whitespace-normal text-muted-foreground">{item.task}</TableCell>
                    <TableCell>
                      <StatusPill status={item.status} />
                    </TableCell>
                    <TableCell>{item.model || "—"}</TableCell>
                    <TableCell>{item.tokens || "—"}</TableCell>
                    <TableCell>{formatDuration(item.durationMs)}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {hydrated && item.startedAt ? format(new Date(item.startedAt), "d MMM HH:mm") : ""}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : null}

          {tab === "history" && query.isSuccess && history.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">No agent runs recorded yet.</div>
          ) : null}

          {tab === "metrics" ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Agent</TableHead>
                  <TableHead>Runs</TableHead>
                  <TableHead>Success</TableHead>
                  <TableHead>Avg duration</TableHead>
                  <TableHead>Tokens</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(query.data?.metrics ?? [])
                  .filter((item) => agentFilter === "all" || item.key === agentFilter)
                  .map((item) => (
                    <TableRow key={item.key}>
                      <TableCell className="font-medium">{item.label}</TableCell>
                      <TableCell>{item.runs}</TableCell>
                      <TableCell>{item.successRate}%</TableCell>
                      <TableCell>{formatDuration(item.avgDurationMs)}</TableCell>
                      <TableCell>{item.tokens.toLocaleString()}</TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          ) : null}
        </section>

        <aside className="space-y-4">
          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 text-sm font-semibold text-[#10284a] dark:text-white">Current Run Details</div>
            {workflow?.id ? (
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Run ID</dt>
                  <dd className="font-medium">{workflow.executionId.slice(0, 8)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Workflow</dt>
                  <dd className="font-medium capitalize">{workflow.type.replace("-", " ")}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Status</dt>
                  <dd className="font-medium capitalize">{workflow.status}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Started</dt>
                  <dd>{hydrated && workflow.startedAt ? format(new Date(workflow.startedAt), "d MMM, HH:mm") : "—"}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Stage</dt>
                  <dd className="max-w-[140px] truncate">{workflow.currentStage || "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Topics</dt>
                  <dd className="mt-1 text-sm">
                    {workflow.topics.length
                      ? workflow.topics.map((topic) => `${topic.title} (${topic.pillarName})`).join(", ")
                      : "None selected yet"}
                  </dd>
                </div>
                {workflow.error ? <p className="text-xs text-destructive">{workflow.error}</p> : null}
              </dl>
            ) : (
              <p className="text-sm text-muted-foreground">No workflow has run yet. Start one to see live details.</p>
            )}
          </section>

          <section className="rounded-2xl bg-[#0f172a] p-4 text-white shadow-xs">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Activity className="size-4 text-emerald-400" />
                Live Logs
              </div>
              <button type="button" className="text-xs text-sky-300 hover:underline" onClick={() => setLogsOpen(true)}>
                View All →
              </button>
            </div>
            <ul className="space-y-1.5 font-mono text-[11px] leading-4">
              {(query.data?.logs ?? []).slice(0, 6).map((log, index) => (
                <li key={`${log.at}-${index}`} className="flex gap-2">
                  <span className="text-slate-400">{hydrated ? format(new Date(log.at), "HH:mm:ss") : ""}</span>
                  <span className={log.level === "error" ? "text-red-300" : "text-emerald-300"}>●</span>
                  <span className="min-w-0 flex-1 truncate text-slate-100">{log.message}</span>
                </li>
              ))}
              {query.isSuccess && (query.data?.logs.length ?? 0) === 0 ? (
                <li className="text-slate-400">No agent activity yet.</li>
              ) : null}
            </ul>
          </section>

          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#10284a] dark:text-white">
              <Shield className="size-4 text-[#2563eb]" />
              System Health
            </div>
            <div className="grid grid-cols-3 gap-2">
              <HealthDot ok={Boolean(query.data?.health.mongodb)} label="MongoDB" detail={query.data?.health.mongodb ? "Healthy" : "Down"} />
              <HealthDot ok={Boolean(query.data?.health.redis)} label="Redis" detail={query.data?.health.redis ? "Healthy" : "Down"} />
              <HealthDot ok={Boolean(query.data?.health.aiProviders)} label="AI Providers" detail={query.data?.health.aiProviders ? "Online" : "Missing"} />
            </div>
            <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
              <Cpu className="size-3.5" />
              Worker {query.data?.health.worker ? "online" : "offline"}
            </div>
          </section>
        </aside>
      </div>

      <Dialog open={Boolean(detail)} onOpenChange={(open) => !open && setDetail(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{detail?.label ?? "Agent"}</DialogTitle>
            <DialogDescription>{detail?.task}</DialogDescription>
          </DialogHeader>
          {detail ? (
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Status</dt>
                <dd>
                  <StatusPill status={detail.status} />
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Model</dt>
                <dd>{detail.model || "—"}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Tokens</dt>
                <dd>{detail.tokens || "—"}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Duration</dt>
                <dd>{formatDuration(detail.durationMs)}</dd>
              </div>
              {detail.error ? <p className="text-sm text-destructive">{detail.error}</p> : null}
            </dl>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={logsOpen} onOpenChange={setLogsOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Live Logs</DialogTitle>
            <DialogDescription>Recent workflow and agent activity for this client.</DialogDescription>
          </DialogHeader>
          <ul className="max-h-80 space-y-2 overflow-y-auto font-mono text-xs">
            {(query.data?.logs ?? []).map((log, index) => (
              <li key={`${log.at}-${index}`}>
                <span className="text-muted-foreground">{hydrated ? format(new Date(log.at), "d MMM HH:mm:ss") : ""}</span> {log.message}
              </li>
            ))}
            {query.isSuccess && (query.data?.logs.length ?? 0) === 0 ? <li className="text-muted-foreground">No agent activity yet.</li> : null}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}
