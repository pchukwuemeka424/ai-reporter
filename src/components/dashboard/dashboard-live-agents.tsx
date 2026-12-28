"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Robot as RobotIcon } from "@phosphor-icons/react";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import { apiGet } from "@/lib/api/client";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { fallbackPolling, useLive } from "@/components/dashboard/live-context";
import {
  AgentIcon,
  agentInfo,
  deriveFlowState,
  flowKind,
  GUIDE_STEPS,
  readableSummary,
  RUN_LABELS,
  STATUS_LABELS,
  type FlowKind,
  type LivePayload,
} from "@/components/dashboard/agent-catalog";
import { NativeSelect } from "@/components/ui/native-select";
import { Button } from "@/components/ui/button";
import { ErrorNote } from "@/components/ui/feedback";
import { nodeLabel, type LiveEvent } from "@/lib/live/types";
import { cn } from "@/lib/utils";

const AgentFlow = dynamic(() => import("@/components/dashboard/agent-flow").then((module) => module.AgentFlow), {
  ssr: false,
  loading: () => <div className="h-[260px] animate-pulse bg-muted/50 md:h-[420px]" />,
});

const EMPTY_EVENTS: LiveEvent[] = [];

type AgentStatusResolver = (ids: string[], fallback: string) => string;

interface DashboardLiveAgentsProps {
  workerOffline?: boolean;
  actions?: ReactNode;
  children?: ReactNode | ((resolve: AgentStatusResolver) => ReactNode);
}

export function DashboardLiveAgents({ workerOffline = false, actions, children }: DashboardLiveAgentsProps) {
  const { clientId } = useClient();
  return <LiveAgentsPanel key={clientId} clientId={clientId} workerOffline={workerOffline} actions={actions}>{children}</LiveAgentsPanel>;
}

function statusColor(status: string) {
  if (status === "running") return "text-blue-600 dark:text-blue-400";
  if (status === "completed") return "text-emerald-600 dark:text-emerald-400";
  if (status === "failed") return "text-red-600 dark:text-red-400";
  if (status === "idle") return "text-muted-foreground";
  return "text-amber-600 dark:text-amber-400";
}

function LiveAgentsPanel({ clientId, workerOffline, actions, children }: DashboardLiveAgentsProps & { clientId: string }) {
  const { events: incoming, connection, syncVersion } = useLive();
  const queryClient = useQueryClient();
  const [run, setRun] = useState("");
  const [diagram, setDiagram] = useState<FlowKind | null>(null);
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [guide, setGuide] = useState<{ step: number; playing: boolean } | null>(null);

  const followedFlow = diagram ?? "daily";
  const query = useQuery({
    queryKey: ["live", clientId, run, run ? null : followedFlow],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<LivePayload>(withClientId(`/api/live?${run ? `run=${encodeURIComponent(run)}` : `flow=${followedFlow}`}`, clientId)),
    placeholderData: keepPreviousData,
    refetchInterval: () => fallbackPolling(8000),
  });

  const latest = incoming.at(-1);
  const latestRun = latest?.workflowRunId;
  const selectedRun = query.data?.selected ?? null;

  useEffect(() => {
    if (!latestRun) return;
    const known = query.data?.runs.some((item) => item.id === latestRun);
    if ((!run && latestRun !== selectedRun) || (query.data && !known)) {
      const timer = setTimeout(() => {
        void queryClient.invalidateQueries({ queryKey: ["live", clientId, run] });
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [latestRun, run, selectedRun, clientId, query.data, queryClient]);

  useEffect(() => {
    if (syncVersion > 0) void queryClient.invalidateQueries({ queryKey: ["live", clientId] });
  }, [syncVersion, clientId, queryClient]);

  const events = useMemo(() => {
    const map = new Map<string, LiveEvent>();
    for (const event of query.data?.events ?? []) map.set(event.id, event);
    if (selectedRun) {
      for (const event of incoming) {
        if (event.workflowRunId === selectedRun) map.set(event.id, event);
      }
    }
    return [...map.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [query.data, incoming, selectedRun]);

  const actualKind = flowKind(query.data?.selectedType);
  const kind = run ? diagram ?? actualKind : followedFlow;
  const visibleEvents = kind === actualKind ? events : EMPTY_EVENTS;
  const currentRun = query.data?.runs.find((item) => item.id === selectedRun);
  const runStatus = kind === actualKind ? currentRun?.status : undefined;
  const { states, active } = useMemo(() => deriveFlowState(visibleEvents, runStatus), [visibleEvents, runStatus]);
  const activeNodes = [...new Set([...active.values()].map((event) => event.to))];

  const steps = GUIDE_STEPS[kind];
  const guideStep = guide ? steps[guide.step] : null;
  const playing = guide?.playing ?? false;
  const stepIndex = guide?.step ?? 0;

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      setGuide((current) => {
        if (!current || !current.playing) return current;
        if (current.step >= steps.length - 1) return { ...current, playing: false };
        const next = current.step + 1;
        return { step: next, playing: next < steps.length - 1 };
      });
    }, 2800);
    return () => clearTimeout(timer);
  }, [playing, stepIndex, steps.length]);

  const resetView = () => {
    setSelectedNode(null);
    setGuide(null);
  };

  const startGuide = () => {
    setSelectedNode(null);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setGuide({ step: 0, playing: !reduced });
  };

  const moveGuide = (step: number) => {
    setSelectedNode(null);
    setGuide((current) => ({
      step: Math.max(0, Math.min(steps.length - 1, step)),
      playing: Boolean(current?.playing) && step < steps.length - 1,
    }));
  };

  const focusNode =
    selectedNode ??
    guideStep?.nodes[0] ??
    activeNodes[0] ??
    visibleEvents.at(-1)?.to ??
    steps[0].nodes[0];
  const info = agentInfo(focusNode);
  const focusEvent = states.get(focusNode);
  const related = visibleEvents.filter((event) => event.to === focusNode || event.from === focusNode);
  const detailEvent = [...visibleEvents].reverse().find((event) => event.to === focusNode) ?? related.at(-1);

  let focusStatus = focusEvent?.status ?? "idle";
  if (guide) {
    const completed = steps.slice(0, guide.step).some((item) => item.nodes.includes(focusNode));
    focusStatus = guideStep?.nodes.includes(focusNode) ? "running" : completed ? "completed" : "idle";
  }

  const completedCount = [...states.values()].filter((event) => event.status === "completed").length;

  return (
    <section aria-labelledby="dashboard-live-agents" className="dash-card min-w-0 overflow-hidden rounded-3xl border bg-card">
      <div className="dash-live-header flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="dash-live-logo flex size-9 shrink-0 items-center justify-center rounded-2xl text-white">
            <RobotIcon className="size-6" weight="duotone" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="dashboard-live-agents" className="text-base font-semibold">Live Agents</h2>
              <span className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium",
                guide ? "bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300" :
                connection === "connected" ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" :
                "bg-muted text-muted-foreground",
              )}>
                <span className="relative flex size-1.5">
                  {!guide && connection === "connected" && <span className="agent-live-indicator absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60" />}
                  <span className={cn("relative inline-flex size-1.5 rounded-full", guide ? "bg-violet-500" : connection === "connected" ? "bg-emerald-500" : "bg-slate-400")} />
                </span>
                {guide ? "Guided walkthrough" : connection === "connected" ? "Live" : connection === "connecting" ? "Connecting" : "Auto-refresh"}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">See how your agents research, write, review and deliver content.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          {guide ? (
            <Button type="button" variant="outline" size="sm" onClick={resetView}>
              <Activity className="size-3.5" /> Back to live
            </Button>
          ) : (
            <Button type="button" size="sm" variant={actions ? "outline" : "default"} className={actions ? undefined : "bg-violet-600 text-white hover:bg-violet-700"} onClick={startGuide}>
              <Play className="size-3.5" /> Watch how agents work
            </Button>
          )}
          <Button asChild variant="ghost" size="sm">
            <Link href="/dashboard/live">Open monitor <ArrowUpRight className="size-3.5" /></Link>
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-y px-4 py-2">
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 @3xl/main:w-auto">
          <NativeSelect
            aria-label="Dashboard workflow run"
            className="w-full min-w-0 sm:w-[320px]"
            size="sm"
            value={run}
            onChange={(event) => {
              setRun(event.target.value);
              setDiagram(null);
              resetView();
            }}
          >
            <option value="">
              {run || followedFlow === "daily" ? "Follow latest daily content" : followedFlow === "revision" ? "Follow latest revision" : "Follow latest newsletter"}
            </option>
            {(query.data?.runs ?? []).map((item) => (
              <option key={item.id} value={item.id}>
                {format(new Date(item.startedAt), "d MMM HH:mm")} · {RUN_LABELS[item.type] ?? item.type} · {item.status}
                {item.title ? ` · ${item.title.slice(0, 50)}` : ""}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            aria-label="Dashboard workflow diagram"
            size="sm"
            value={kind}
            onChange={(event) => {
              setRun("");
              setDiagram(event.target.value as FlowKind);
              resetView();
            }}
          >
            <option value="daily">Daily content flow</option>
            <option value="revision">Revision flow</option>
            <option value="newsletter">Newsletter flow</option>
          </NativeSelect>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {guide ? (
            <span>Animated simulation for demonstration</span>
          ) : (
            <>
              <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-blue-600" />{activeNodes.length} active</span>
              <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-emerald-600" />{completedCount} completed</span>
              {runStatus && <span className="capitalize">Run: {runStatus.replaceAll("_", " ")}</span>}
            </>
          )}
        </div>
      </div>

      {(query.error || workerOffline || (runStatus === "failed" && currentRun?.error)) && (
        <div className="space-y-2 border-b px-4 py-3">
          <ErrorNote error={query.error} />
          {workerOffline && <p className="text-xs text-amber-700 dark:text-amber-400">The workflow worker is offline. Start it with npm run worker.</p>}
          {runStatus === "failed" && currentRun?.error && !guide && <p className="break-words text-xs text-red-600 dark:text-red-400">{currentRun.error}</p>}
        </div>
      )}

      <AgentFlow
        key={`${clientId}:${kind}`}
        kind={kind}
        events={visibleEvents}
        selected={selectedNode}
        onSelect={(id) => {
          setSelectedNode(id);
          setGuide((current) => current ? { ...current, playing: false } : null);
        }}
        guide={guide}
        runStatus={runStatus}
        compact
      />

      <div className="flex gap-2 overflow-x-auto border-t px-3 py-2.5 sm:hidden" aria-label="Select an agent">
        {[...new Set([
          ...steps.flatMap((item) => item.nodes),
          ...(kind === "daily" ? ["topic-strategist", "halt"] : kind === "revision" ? ["halt"] : []),
        ])].map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={focusNode === id}
            onClick={() => {
              setSelectedNode(id);
              setGuide((current) => current ? { ...current, playing: false } : null);
            }}
            className={cn(
              "flex shrink-0 items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-medium",
              focusNode === id ? "border-blue-500 bg-blue-50 dark:bg-blue-500/10" : "bg-card",
            )}
          >
            <AgentIcon id={id} className="size-6 rounded-md" iconClassName="size-3.5" />
            {nodeLabel(id)}
          </button>
        ))}
      </div>

      {guide && guideStep && (
        <div className="border-t bg-violet-50/50 px-4 py-3 dark:bg-violet-500/5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="icon-sm" aria-label="Previous step" disabled={guide.step === 0} onClick={() => moveGuide(guide.step - 1)}>
                <ChevronLeft className="size-4" />
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setSelectedNode(null);
                  setGuide((current) => {
                    if (!current) return current;
                    if (current.step >= steps.length - 1) return { step: 0, playing: true };
                    return { ...current, playing: !current.playing };
                  });
                }}
              >
                {guide.playing ? <><Pause className="size-3.5" /> Pause</> :
                  guide.step === steps.length - 1 ? <><RotateCcw className="size-3.5" /> Replay</> :
                  <><Play className="size-3.5" /> Play</>}
              </Button>
              <Button type="button" variant="outline" size="icon-sm" aria-label="Next step" disabled={guide.step === steps.length - 1} onClick={() => moveGuide(guide.step + 1)}>
                <ChevronRight className="size-4" />
              </Button>
              <span className="ml-1 text-xs font-medium">Step {guide.step + 1} of {steps.length} · {guideStep.title}</span>
            </div>
            <span className="text-xs text-muted-foreground">Select any node to inspect it</span>
          </div>
          <div className="mt-3 flex gap-1" aria-label="Walkthrough steps">
            {steps.map((item, index) => (
              <button
                key={item.title}
                type="button"
                aria-label={`Step ${index + 1}: ${item.title}`}
                aria-current={index === guide.step ? "step" : undefined}
                title={item.title}
                onClick={() => {
                  setSelectedNode(null);
                  setGuide({ step: index, playing: false });
                }}
                className={cn("h-1.5 flex-1 rounded-full transition-colors", index <= guide.step ? "bg-blue-600" : "bg-slate-200 hover:bg-slate-300 dark:bg-slate-700")}
              />
            ))}
          </div>
        </div>
      )}

      {typeof children === "function"
        ? children((ids, fallback) => {
            if (guideStep) {
              if (guideStep.nodes.some((id) => ids.includes(id))) return "Running";
              const done = steps.slice(0, guide?.step ?? 0).some((item) => item.nodes.some((id) => ids.includes(id)));
              return done ? "Ready" : "Idle";
            }
            if (activeNodes.some((id) => ids.includes(id))) return "Running";
            if (run || diagram) {
              const matching = ids.map((id) => states.get(id)).filter((event): event is LiveEvent => Boolean(event));
              if (matching.some((event) => event.status === "failed")) return "Failed";
              if (matching.some((event) => event.status === "completed")) return "Ready";
              return "Idle";
            }
            return fallback;
          })
        : children}

      <div className="grid border-t @3xl/main:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="min-w-0 px-4 py-3">
          <div key={`${focusNode}:${guide?.step ?? "live"}`} className="n8n-enter">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <AgentIcon id={focusNode} className="size-9" iconClassName="size-5" status={focusStatus} />
                <div className="min-w-0">
                  <div className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                    {selectedNode ? "Selected node" : guide ? "Walkthrough" : activeNodes.length ? "Working now" : "Agent details"}
                  </div>
                  <h3 className="text-sm font-semibold">
                    {!selectedNode && guideStep ? guideStep.nodes.map(nodeLabel).join(" + ") : nodeLabel(focusNode)}
                  </h3>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className={cn("text-xs font-medium", statusColor(focusStatus))}>
                  {guide && focusStatus === "running" ? "Explaining" : STATUS_LABELS[focusStatus] ?? focusStatus}
                </span>
                {selectedNode && (
                  <Button type="button" variant="ghost" size="icon-xs" aria-label="Clear selected node" onClick={() => setSelectedNode(null)}>
                    <X className="size-3.5" />
                  </Button>
                )}
              </div>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              {!selectedNode && guideStep ? guideStep.description : info.description}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-lg border bg-muted/40 px-2.5 py-1.5"><span className="text-muted-foreground">Input: </span>{info.input}</span>
              <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span className="rounded-lg border bg-muted/40 px-2.5 py-1.5"><span className="text-muted-foreground">Output: </span>{info.output}</span>
            </div>
            {!guide && detailEvent && (
              <div className="mt-3 rounded-lg bg-muted/50 p-3">
                <div className="mb-1 text-[11px] font-medium text-muted-foreground">Latest message</div>
                <p className={cn("line-clamp-3 text-xs leading-relaxed break-words", detailEvent.error && "text-red-600 dark:text-red-400")}>
                  {detailEvent.error || readableSummary(detailEvent.summary)}
                </p>
                {(detailEvent.model || detailEvent.durationMs != null) && (
                  <p className="mt-1.5 text-[11px] break-words text-muted-foreground">
                    {[detailEvent.model, detailEvent.durationMs != null ? `${(detailEvent.durationMs / 1000).toFixed(1)}s` : null].filter(Boolean).join(" · ")}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="min-w-0 border-t px-4 py-3 @3xl/main:border-t-0 @3xl/main:border-l">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold"><Activity className="size-4 text-blue-600 dark:text-blue-400" /> Recent agent activity</h3>
            {currentRun && kind === actualKind && (
              <span className="truncate text-xs text-muted-foreground">{RUN_LABELS[currentRun.type] ?? currentRun.type}</span>
            )}
          </div>
          {visibleEvents.length > 0 ? (
            <ol className="max-h-[180px] divide-y overflow-y-auto">
              {[...visibleEvents].reverse().slice(0, 6).map((event) => (
                <li key={event.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setGuide(null);
                      setSelectedNode(event.to);
                    }}
                    className={cn("flex w-full items-start gap-2.5 rounded-lg px-1 py-2 text-left transition-colors hover:bg-muted/60", selectedNode === event.to && "bg-muted/60")}
                  >
                    <AgentIcon id={event.to} className="size-7 rounded-lg" iconClassName="size-4" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium">
                          {event.from && event.from !== event.to ? `${nodeLabel(event.from)} → ` : ""}{nodeLabel(event.to)}
                        </span>
                        <time className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{format(new Date(event.createdAt), "HH:mm:ss")}</time>
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                        <span className={statusColor(event.status)}>{STATUS_LABELS[event.status] ?? event.status}</span>
                        {" · "}{event.error || readableSummary(event.summary)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <div className="flex min-h-36 flex-col items-center justify-center text-center">
              <Activity className="mb-2 size-6 text-muted-foreground/60" />
              <p className="text-sm font-medium">{query.isLoading ? "Loading agent activity…" : "No agent activity yet"}</p>
              <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                {query.isLoading ? "Fetching the latest workflow." : "Start a workflow to see live handoffs, or watch the animated walkthrough."}
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
