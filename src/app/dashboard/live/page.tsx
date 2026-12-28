"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { apiGet } from "@/lib/api/client";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { fallbackPolling, useLive } from "@/components/dashboard/live-context";
import { AutomationToggle } from "@/components/dashboard/live-controls";
import { AutomationPanel } from "@/components/dashboard/automation-panel";
import { PageHeader } from "@/components/dashboard/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import { Button } from "@/components/ui/button";
import { ErrorNote } from "@/components/ui/feedback";
import { nodeLabel, type LiveEvent } from "@/lib/live/types";
import type { FlowKind } from "@/components/dashboard/agent-flow";
import { AgentIcon, agentInfo, readableSummary } from "@/components/dashboard/agent-catalog";
import { AgentWalkthrough, useAgentWalkthrough } from "@/components/dashboard/agent-walkthrough";

const AgentFlow = dynamic(() => import("@/components/dashboard/agent-flow").then((module) => module.AgentFlow), {
  ssr: false,
  loading: () => <div className="h-[460px] rounded-xl border bg-card md:h-[560px]" />,
});

interface LivePayload {
  selected: string | null;
  selectedType: string | null;
  runs: Array<{
    id: string;
    type: string;
    status: string;
    startedAt: string;
    title: string;
    error: string | null;
  }>;
  events: LiveEvent[];
}

const RUN_LABELS: Record<string, string> = {
  "daily-content": "Daily posts",
  "manual-rerun": "Manual posts",
  "manual-topic": "Chosen topic",
  "content-revision": "Revision",
  newsletter: "Newsletter",
  "research-ingestion": "Research",
};

function kindOf(type?: string | null): FlowKind {
  if (type === "content-revision") return "revision";
  if (type === "newsletter") return "newsletter";
  return "daily";
}

export default function LivePage() {
  const { clientId } = useClient();
  const { events: incoming, syncVersion } = useLive();
  const queryClient = useQueryClient();
  const [run, setRun] = useState("");
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [preview, setPreview] = useState<FlowKind | null>(null);

  const followedFlow = preview ?? "daily";
  const query = useQuery({
    queryKey: ["live", clientId, run, run ? null : followedFlow],
    enabled: Boolean(clientId),
    queryFn: () =>
      apiGet<LivePayload>(withClientId(`/api/live?${run ? `run=${encodeURIComponent(run)}` : `flow=${followedFlow}`}`, clientId)),
    refetchInterval: () => fallbackPolling(8000),
  });

  const latest = incoming.at(-1);
  const latestRun = latest?.workflowRunId;
  const selected = query.data?.selected ?? null;

  useEffect(() => {
    if (!run && latestRun && selected && latestRun !== selected) {
      const timer = setTimeout(() => {
        void queryClient.invalidateQueries({ queryKey: ["live", clientId, ""] });
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [run, latestRun, selected, clientId, queryClient]);

  useEffect(() => {
    if (!run && latestRun && !selected) {
      void queryClient.invalidateQueries({ queryKey: ["live", clientId, ""] });
    }
  }, [run, latestRun, selected, clientId, queryClient]);

  useEffect(() => {
    if (syncVersion > 0) void queryClient.invalidateQueries({ queryKey: ["live"] });
  }, [syncVersion, queryClient]);

  // Refresh the run list when a new workflow appears.
  useEffect(() => {
    if (!latestRun) return;
    const current = queryClient.getQueryData<LivePayload>(["live", clientId, run, run ? null : followedFlow]);
    if (current && !current.runs.some((item) => item.id === latestRun)) {
      void queryClient.invalidateQueries({ queryKey: ["live", clientId, run] });
    }
  }, [latestRun, clientId, run, followedFlow, queryClient]);

  const events = useMemo(() => {
    const map = new Map<string, LiveEvent>();
    for (const event of query.data?.events ?? []) map.set(event.id, event);
    if (selected) {
      for (const event of incoming) {
        if (event.workflowRunId === selected) map.set(event.id, event);
      }
    }
    return [...map.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [query.data, incoming, selected]);

  const kind = run ? preview ?? kindOf(query.data?.selectedType) : followedFlow;
  const visibleEvents = useMemo(
    () => (kind !== kindOf(query.data?.selectedType) ? [] : events),
    [kind, events, query.data?.selectedType],
  );
  const nodeEvents = selectedNode
    ? visibleEvents.filter((event) => event.to === selectedNode || event.from === selectedNode)
    : [];
  const completed = visibleEvents.filter((event) => event.status === "completed" && event.executionId);
  const { guide, setGuide } = useAgentWalkthrough(kind);
  const currentRun = query.data?.runs.find((item) => item.id === selected);
  const cost = completed.reduce((sum, event) => sum + (event.costUsd ?? 0), 0);

  return (
    <div className="flex flex-col gap-4 pt-4 md:gap-6">
      <PageHeader
        title="Live Agents"
        description="Watch agents hand work to each other and manage the automated daily schedule."
        actions={<AutomationToggle large />}
      />

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle>Agent communication</CardTitle>
            <div className="flex w-full flex-wrap gap-2 sm:w-auto">
              <NativeSelect
                aria-label="Workflow run"
                className="max-w-full sm:max-w-[380px]"
                value={run}
                onChange={(event) => {
                  setRun(event.target.value);
                  setPreview(null);
                  setGuide(null);
                  setSelectedNode(null);
                }}
              >
                <option value="">
                  {run || followedFlow === "daily" ? "Follow latest daily content" : followedFlow === "revision" ? "Follow latest revision" : "Follow latest newsletter"}
                </option>
                {(query.data?.runs ?? []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {format(new Date(item.startedAt), "d MMM HH:mm")} · {RUN_LABELS[item.type] ?? item.type} · {item.status}
                    {item.title ? ` · ${item.title.slice(0, 60)}` : ""}
                  </option>
                ))}
              </NativeSelect>
              <NativeSelect
                aria-label="Workflow diagram"
                value={kind}
                onChange={(event) => {
                  setRun("");
                  setPreview(event.target.value as FlowKind);
                  setSelectedNode(null);
                  setGuide(null);
                }}
              >
                <option value="daily">Daily content flow</option>
                <option value="revision">Revision flow</option>
                <option value="newsletter">Newsletter flow</option>
              </NativeSelect>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <ErrorNote error={query.error} />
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
            runStatus={kind !== kindOf(query.data?.selectedType) ? undefined : currentRun?.status}
          />
          <AgentWalkthrough
            kind={kind}
            guide={guide}
            onChange={(next) => {
              setGuide(next);
              if (next) setSelectedNode(null);
            }}
          />
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>Drag to pan, scroll to zoom, and select a node for details.</span>
            <span>{visibleEvents.length} events</span>
            <span>Cost: ${cost.toFixed(4)}</span>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Message timeline</CardTitle></CardHeader>
          <CardContent>
            {visibleEvents.length === 0 ? (
              <p className="text-sm text-muted-foreground">No agent messages for this workflow yet.</p>
            ) : (
              <ol className="max-h-[520px] divide-y overflow-y-auto">
                {[...visibleEvents].reverse().map((event) => (
                  <li key={event.id}>
                    <button
                      type="button"
                      className="flex w-full items-start gap-3 py-2.5 text-left hover:bg-muted/50"
                      onClick={() => {
                        setSelectedNode(event.to);
                        setGuide(null);
                      }}
                    >
                      <AgentIcon id={event.to} className="size-8 rounded-lg" />
                      <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                        <span className="text-xs text-muted-foreground">{format(new Date(event.createdAt), "HH:mm:ss")}</span>
                        <span className="font-medium">
                          {event.from ? `${nodeLabel(event.from)} → ` : ""}{nodeLabel(event.to)}
                        </span>
                        <Status status={event.status} />
                        {event.platform && <span className="text-xs capitalize text-muted-foreground">{event.platform}</span>}
                      </div>
                      <p className="mt-1 line-clamp-2 break-words text-sm text-muted-foreground">{event.error || readableSummary(event.summary)}</p>
                      </div>
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>{selectedNode ? nodeLabel(selectedNode) : "Node details"}</CardTitle>
              {selectedNode && (
                <Button type="button" size="xs" variant="ghost" onClick={() => setSelectedNode(null)}>Clear</Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="max-h-[520px] space-y-3 overflow-y-auto">
            {selectedNode && (
              <div className="flex items-start gap-3 rounded-lg bg-muted/50 p-3">
                <AgentIcon id={selectedNode} />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-muted-foreground">{agentInfo(selectedNode).category}</p>
                  <p className="mt-1 text-sm leading-relaxed">{agentInfo(selectedNode).description}</p>
                </div>
              </div>
            )}
            {!selectedNode ? (
              <p className="text-sm text-muted-foreground">Select a node in the graph to see its messages.</p>
            ) : nodeEvents.length === 0 ? (
              <p className="text-sm text-muted-foreground">This node has no activity in the selected run.</p>
            ) : (
              [...nodeEvents].reverse().slice(0, 30).map((event) => (
                <div key={event.id} className="space-y-1 rounded-lg border p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">
                      {event.from ? `${nodeLabel(event.from)} → ` : ""}{nodeLabel(event.to)}
                    </span>
                    <Status status={event.status} />
                  </div>
                  {event.topic && <p className="text-xs text-muted-foreground">{event.topic}</p>}
                  <p className="whitespace-pre-wrap break-words">{readableSummary(event.summary)}</p>
                  {event.error && <p className="break-words text-red-600">{event.error}</p>}
                  <p className="text-xs text-muted-foreground">
                    {[
                      format(new Date(event.createdAt), "HH:mm:ss"),
                      event.platform,
                      event.model,
                      event.durationMs != null ? `${(event.durationMs / 1000).toFixed(1)}s` : null,
                      event.costUsd != null ? `$${event.costUsd.toFixed(4)}` : null,
                    ].filter(Boolean).join(" · ")}
                  </p>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      <AutomationPanel />
    </div>
  );
}

function Status({ status }: { status: LiveEvent["status"] }) {
  const color =
    status === "running" ? "text-blue-600 dark:text-blue-400" :
    status === "completed" ? "text-emerald-600 dark:text-emerald-400" :
    status === "failed" ? "text-red-600 dark:text-red-400" :
    "text-amber-600 dark:text-amber-400";
  return <span className={`text-xs capitalize ${color}`}>{status}</span>;
}
