"use client";

import type { CSSProperties, ReactNode } from "react";
import { fallbackPolling } from "@/components/dashboard/live-context";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import {
  ArrowUpRight,
  CalendarBlank,
  ChartDonut,
  CheckCircle,
  ClipboardText,
  GlobeHemisphereWest,
  LightbulbFilament,
  Newspaper,
  NotePencil,
  Play,
  Robot,
  RssSimple,
  SealCheck,
  Stack,
  type Icon as PhosphorIcon,
} from "@phosphor-icons/react";
import { apiGet, apiSend } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { ErrorNote, SuccessNote, useAction } from "@/components/ui/feedback";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { cn } from "@/lib/utils";
import { platformsLabel, type DisplayStatus } from "@/lib/content/post-state";
import { queuedMessage, type QueuedJob } from "@/components/dashboard/generate-post";
import { formatPostDate, PlatformMarks, PostError, PostMeta, STATUS_STYLES, type PostStateFields } from "@/components/dashboard/post-status";
import { DashboardLiveAgents } from "@/components/dashboard/dashboard-live-agents";
import { AgentIcon, agentInfo, agentMotion } from "@/components/dashboard/agent-catalog";

interface Overview {
  latestWorkflow?: { status?: string; currentStage?: string; error?: string };
  latestJob?: { status?: string; error?: string; date?: string } | null;
  postsGenerated: number;
  pendingApprovals: number;
  approvedContent: number;
  topicsInQueue: number;
  contentPublished: number;
  failedWorkflows: number;
  todayTopic: (PostStateFields & {
    id: string;
    title: string;
    description: string;
    pillarName: string;
    keywords: string[];
    isToday: boolean;
  }) | null;
  pendingDrafts: Array<{ id: string; platforms: string[]; scheduledDate?: string; title: string; createdAt: string }>;
  calendar: Array<{
    date: string;
    weekday: string;
    day: string;
    month: string;
    isToday: boolean;
    published: boolean;
    scheduled: boolean;
    status: DisplayStatus | null;
    count: number;
  }>;
  latestIntel: Array<{ title: string; publisher: string; url: string; retrievedAt: string; tag: string }>;
  workflowSteps: Array<{ key: string; label: string; state: "done" | "current" | "pending" | "failed" }>;
  workflowLabel: string;
  pillarPerformance: Array<{ key: string; name: string; count: number; percent: number }>;
  postsThisMonth: number;
  agentStatus: Array<{ key: string; label: string; status: string }>;
}

const METRICS = [
  { key: "postsGenerated", label: "Posts Generated", hint: "Today", icon: NotePencil, color: "#6366f1" },
  { key: "pendingApprovals", label: "Pending Approval", hint: "Awaiting your review", icon: ClipboardText, color: "#f59e0b" },
  { key: "approvedContent", label: "Approved", hint: "All time", icon: CheckCircle, color: "#10b981" },
  { key: "topicsInQueue", label: "Upcoming Posts", hint: "On future dates", icon: Stack, color: "#a855f7" },
  { key: "contentPublished", label: "Content Published", hint: "This month", icon: GlobeHemisphereWest, color: "#06b6d4" },
] as const;

const AGENT_STATUS_IDS: Record<string, string> = {
  assignment: "assignment-editor",
  research: "desk-research",
  verification: "research-verification",
  risk: "risk-analysis",
  strategy: "editorial-standards",
  writing: "copy-editor",
  factcheck: "fact-checker",
  safety: "safety-compliance",
  editorial: "editorial-quality",
};

const PILLAR_COLORS = ["#6366f1", "#10b981", "#f97316", "#ec4899", "#a855f7", "#06b6d4", "#eab308"];

function tint(color: string): CSSProperties {
  return { "--tone": color } as CSSProperties;
}

function SectionTitle({ icon: Icon, color, children }: { icon: PhosphorIcon; color: string; children: ReactNode }) {
  return (
    <h2 className="flex items-center gap-2.5 text-sm font-semibold">
      <span className="dash-title-icon" style={tint(color)} aria-hidden="true">
        <Icon className="size-[18px]" weight="duotone" />
      </span>
      {children}
    </h2>
  );
}

function SectionLink({ href, children = "View all" }: { href: string; children?: ReactNode }) {
  return (
    <Link href={href} className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-violet-600 transition-colors hover:bg-violet-500/10 dark:text-violet-300">
      {children}<ArrowUpRight className="size-3.5" />
    </Link>
  );
}

function Donut({ items, total }: { items: Overview["pillarPerformance"]; total: number }) {
  const stops: string[] = [];
  let cursor = 0;
  items.forEach((item, index) => {
    const next = cursor + item.percent;
    stops.push(`${PILLAR_COLORS[index % PILLAR_COLORS.length]} ${cursor}% ${next}%`);
    cursor = next;
  });
  const background = total > 0 ? `conic-gradient(${stops.join(", ")})` : "conic-gradient(var(--muted) 0 100%)";

  return (
    <div className="relative size-36 shrink-0 rounded-full" style={{ background }}>
      <div className="absolute inset-[14px] flex flex-col items-center justify-center rounded-full bg-card text-center">
        <div className="text-[11px] text-muted-foreground">This Month</div>
        <div className="text-3xl font-semibold tabular-nums">{total}</div>
        <div className="text-[11px] text-muted-foreground">Posts</div>
      </div>
    </div>
  );
}

export default function OverviewPage() {
  const { clientId } = useClient();
  const query = useQuery({
    queryKey: ["overview", clientId],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<Overview>(withClientId("/api/dashboard/overview", clientId)),
    refetchInterval: (current) => {
      const status = current.state.data?.latestWorkflow?.status ?? current.state.data?.latestJob?.status;
      return fallbackPolling(status === "queued" || status === "running" ? 4000 : false);
    },
  });
  const workerQuery = useQuery({
    queryKey: ["worker-health"],
    queryFn: async () => {
      const response = await fetch("/api/health/worker", { credentials: "include" });
      return (await response.json()) as { worker?: boolean };
    },
    refetchInterval: () => fallbackPolling(8000),
  });
  const data = query.data;
  const action = useAction();
  const pipelineBusy = data?.latestWorkflow?.status === "queued" || data?.latestWorkflow?.status === "running" || data?.latestJob?.status === "queued" || data?.latestJob?.status === "running";
  const runWorkflowButton = (
    <Button
      size="sm"
      className="rounded-lg bg-violet-600 font-semibold text-white hover:bg-violet-700"
      disabled={!clientId || action.pending !== null || pipelineBusy}
      onClick={() =>
        action.run("run", async () => {
          const job = await apiSend<QueuedJob>(withClientId("/api/jobs", clientId), "POST");
          const health = await fetch("/api/health/worker", { credentials: "include" }).then(
            (response) => response.json() as Promise<{ worker?: boolean }>,
          );
          await Promise.all([query.refetch(), workerQuery.refetch()]);
          return health.worker
            ? queuedMessage(job)
            : `Queued for ${formatPostDate(job.date)}. The worker is offline, so generation will start when the worker is available.`;
        })
      }
    >
      <Play className="size-4" weight="fill" />
      {pipelineBusy ? "Workflow running…" : "Run workflow now"}
    </Button>
  );

  return (
    <div className="dash-root flex flex-col gap-5 pt-4">
      <ErrorNote error={query.error ?? action.error} />
      <SuccessNote message={action.message} />
      {data?.latestJob && ["failed", "dead_letter"].includes(data.latestJob.status ?? "") && data.latestJob.error ? (
        <PostError error={`No post was saved for ${formatPostDate(data.latestJob.date)}. ${data.latestJob.error.slice(0, 400)}`} />
      ) : null}

      <h1 className="sr-only">Overview</h1>

      <section className="grid grid-cols-2 gap-3 @3xl/main:grid-cols-5">
        {METRICS.map((metric, index) => {
          const Icon = metric.icon;
          const value = data?.[metric.key] ?? 0;
          return (
            <div
              key={metric.key}
              className={cn("dash-card dash-metric overflow-hidden rounded-2xl border px-3 py-2.5", index === METRICS.length - 1 && "col-span-2 @3xl/main:col-span-1")}
              style={tint(metric.color)}
            >
              <div className="flex items-center justify-between gap-1.5">
                <div className="min-w-0 text-xs leading-tight font-medium text-muted-foreground">{metric.label}</div>
                <div className="dash-metric-icon">
                  <Icon className="size-4" weight="duotone" />
                </div>
              </div>
              <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2">
                <span className="text-2xl leading-none font-semibold tracking-tight tabular-nums">{value}</span>
                <span className="text-[11px] text-muted-foreground">{metric.hint}</span>
              </div>
            </div>
          );
        })}
      </section>

      <DashboardLiveAgents workerOffline={workerQuery.data?.worker === false} actions={runWorkflowButton}>
        {(resolveStatus) => (
          <section aria-label="Agent Status" className="border-t px-4 py-3">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <SectionTitle icon={Robot} color="#8b5cf6">Agent Status</SectionTitle>
              <div className="flex items-center gap-3">
                <span className="hidden items-center gap-1.5 text-[11px] text-muted-foreground sm:inline-flex">
                  <span className="ai-equalizer text-violet-500" aria-hidden="true"><i /><i /><i /></span> Working
                </span>
                <span className="hidden items-center gap-1.5 text-[11px] text-muted-foreground sm:inline-flex">
                  <span className="ai-idle-dot text-emerald-500" aria-hidden="true" /> Idle or ready
                </span>
                <SectionLink href="/dashboard/agents">View monitor</SectionLink>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2.5 @md/main:grid-cols-5 @4xl/main:grid-cols-9">
              {(data?.agentStatus ?? []).map((agent, index) => {
                const id = AGENT_STATUS_IDS[agent.key] ?? agent.key;
                const ids = agent.key === "writing" ? ["professional-desk", "copy-editor"] : [id];
                const status = resolveStatus(ids, agent.status);
                const motion = agentMotion(status);
                return (
                  <div
                    key={agent.key}
                    className="dash-agent flex min-w-0 flex-col items-center rounded-2xl border px-1.5 py-2 text-center"
                    data-motion={motion}
                    style={{ "--agent-color": agentInfo(id).color, "--delay": `${index * -0.37}s` } as CSSProperties}
                  >
                    <div className="relative mb-1.5">
                      <AgentIcon id={id} className="size-9 rounded-xl" iconClassName="size-5" status={status} />
                      <span
                        aria-hidden="true"
                        className={cn(
                          "absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-card",
                          status === "Ready" && "bg-emerald-500",
                          status === "Running" && "bg-violet-500",
                          status === "Failed" && "bg-red-500",
                          status === "Idle" && "bg-slate-400",
                        )}
                      />
                    </div>
                    <div className="flex min-h-7 items-center text-[11px] leading-tight font-semibold">{agent.label}</div>
                    <div
                      className={cn(
                        "mt-1 inline-flex items-center gap-1 text-[11px]",
                        status === "Ready" && "text-emerald-600 dark:text-emerald-400",
                        status === "Running" && "font-medium text-violet-600 dark:text-violet-300",
                        status === "Failed" && "text-red-600 dark:text-red-400",
                        status === "Idle" && "text-muted-foreground",
                      )}
                    >
                      {motion === "working" && <span className="ai-equalizer" aria-hidden="true"><i /><i /><i /></span>}
                      {motion === "working" ? "Working" : status}
                    </div>
                  </div>
                );
              })}
              {!data && (
                <p className="col-span-full py-3 text-center text-xs text-muted-foreground">
                  {query.isError ? "Agent status is unavailable." : "Loading agent status…"}
                </p>
              )}
            </div>
          </section>
        )}
      </DashboardLiveAgents>

      <section className="grid grid-cols-1 gap-4 @4xl/main:grid-cols-2">
        <div className="dash-card rounded-3xl border bg-card p-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <SectionTitle icon={LightbulbFilament} color="#f59e0b">{data?.todayTopic && !data.todayTopic.isToday ? "Latest Post" : "Today's Post"}</SectionTitle>
            {data?.todayTopic ? (
              <span className="rounded-full bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                {data.todayTopic.pillarName}
              </span>
            ) : null}
          </div>
          {data?.todayTopic ? (
            <div className="grid gap-4 md:grid-cols-[132px_1fr]">
              <div className="dash-topic-art relative flex min-h-32 items-center justify-center overflow-hidden rounded-2xl">
                <div className="absolute size-24 rounded-full border border-white/30" />
                <div className="absolute size-36 rounded-full border border-white/20" />
                <div className="dash-topic-icon relative flex size-16 items-center justify-center rounded-2xl bg-white/20 text-white backdrop-blur-sm">
                  <LightbulbFilament className="size-9" weight="duotone" />
                </div>
              </div>
              <div className="min-w-0">
                <h3 className="text-base leading-snug font-semibold">{data.todayTopic.title}</h3>
                <p className="mt-2 line-clamp-3 text-sm text-muted-foreground">{data.todayTopic.description}</p>
                <div className="mt-3 space-y-2">
                  <PostMeta post={data.todayTopic} />
                  <PostError error={data.todayTopic.error} />
                  <Button asChild size="sm" variant="outline" className="rounded-full">
                    <Link href={`/dashboard/studio?post=${data.todayTopic.id}`}>Open post</Link>
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No posts yet. Run the workflow to generate the first daily post.</p>
          )}
        </div>

        <div className="dash-card rounded-3xl border bg-card p-5">
          <div className="mb-4 flex items-center justify-between">
            <SectionTitle icon={SealCheck} color="#10b981">Pending Approvals</SectionTitle>
            <SectionLink href="/dashboard/approvals" />
          </div>
          <ul className="space-y-2">
            {(data?.pendingDrafts ?? []).map((draft) => (
              <li key={draft.id} className="flex items-center gap-3 rounded-xl bg-muted/40 p-2.5 transition-colors hover:bg-muted/80">
                <PlatformMarks post={draft} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{draft.title}</div>
                  <div className="text-xs text-muted-foreground">
                    {formatPostDate(draft.scheduledDate)} · {platformsLabel(draft)}
                  </div>
                </div>
                <Button asChild size="sm" variant="outline" className="rounded-full">
                  <Link href={`/dashboard/studio?post=${draft.id}`}>Review</Link>
                </Button>
              </li>
            ))}
            {data && data.pendingDrafts.length === 0 ? (
              <li className="py-4 text-sm text-muted-foreground">No drafts are waiting for review.</li>
            ) : null}
          </ul>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 @4xl/main:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="dash-card rounded-3xl border bg-card p-5">
          <div className="mb-4 flex items-center justify-between">
            <SectionTitle icon={CalendarBlank} color="#3b82f6">Content Calendar</SectionTitle>
            <SectionLink href="/dashboard/calendar">This Week</SectionLink>
          </div>
          <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
            {(data?.calendar ?? []).map((day) => (
              <div
                key={day.date}
                title={day.status ? STATUS_STYLES[day.status].label : "No post"}
                className={cn(
                  "flex min-h-24 flex-col items-center justify-center rounded-2xl border px-0.5 py-2 text-center transition-transform hover:-translate-y-0.5",
                  day.isToday
                    ? "border-transparent bg-violet-600 text-white"
                    : "border-transparent bg-muted/50",
                )}
              >
                <div className={cn("text-[11px]", day.isToday ? "text-white/85" : "text-muted-foreground")}>{day.weekday}</div>
                <div className="mt-1 text-xs font-semibold">
                  <span className="block sm:inline">{day.month}</span>{" "}
                  <span className="block sm:inline">{day.day}</span>
                </div>
                <div className="mt-2 flex h-4 items-center justify-center">
                  {day.status ? (
                    (() => {
                      const { icon: Icon, badge, label } = STATUS_STYLES[day.status];
                      return (
                        <span className={cn("inline-flex size-5 items-center justify-center rounded-full", badge)} aria-label={label}>
                          <Icon className="size-3" />
                        </span>
                      );
                    })()
                  ) : (
                    <span className={cn("size-1.5 rounded-full border", day.isToday ? "border-white/70" : "border-slate-300 dark:border-slate-600")} />
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="dash-card rounded-3xl border bg-card p-5">
          <div className="mb-4 flex items-center justify-between">
            <SectionTitle icon={RssSimple} color="#ec4899">Recent Intelligence</SectionTitle>
            <SectionLink href="/dashboard/research" />
          </div>
          <ul className="space-y-3">
            {(data?.latestIntel ?? []).map((item, index) => (
              <li key={item.url} className="flex items-start gap-2.5">
                <span className="dash-news-icon" style={tint(PILLAR_COLORS[index % PILLAR_COLORS.length])} aria-hidden="true">
                  <Newspaper className="size-4" weight="duotone" />
                </span>
                <div className="min-w-0 flex-1">
                  <a className="line-clamp-2 text-sm font-medium hover:text-violet-600 sm:line-clamp-1 dark:hover:text-violet-300" href={item.url} target="_blank" rel="noreferrer">
                    {item.title}
                  </a>
                  <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground sm:hidden">
                    <span className="max-w-40 truncate rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium">{item.tag}</span>
                    <span>{formatDistanceToNow(new Date(item.retrievedAt), { addSuffix: true })}</span>
                  </div>
                </div>
                <span className="hidden max-w-24 truncate rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline-block">{item.tag}</span>
                <span className="hidden w-14 shrink-0 text-right text-[11px] text-muted-foreground sm:inline-block">
                  {formatDistanceToNow(new Date(item.retrievedAt), { addSuffix: false })}
                </span>
              </li>
            ))}
            {data && data.latestIntel.length === 0 ? (
              <li className="text-sm text-muted-foreground">No intelligence retrieved yet.</li>
            ) : null}
          </ul>
        </div>
      </section>

      <section className="grid gap-4">
        <div className="dash-card rounded-3xl border bg-card p-5">
          <div className="mb-5 flex items-center gap-2">
            <SectionTitle icon={ChartDonut} color="#06b6d4">Content Pillars Performance</SectionTitle>
          </div>
          <div className="flex flex-col items-center gap-6 sm:flex-row">
            <Donut items={data?.pillarPerformance ?? []} total={data?.postsThisMonth ?? 0} />
            <ul className="grid w-full flex-1 gap-x-8 gap-y-4 @3xl/main:grid-cols-2">
              {(data?.pillarPerformance ?? []).map((pillar, index) => (
                <li key={pillar.key} className="text-sm">
                  <div className="mb-1.5 flex items-center gap-2">
                    <span className="size-2.5 shrink-0 rounded-full" style={{ background: PILLAR_COLORS[index % PILLAR_COLORS.length] }} />
                    <span className="flex-1 truncate">{pillar.name}</span>
                    <span className="font-medium tabular-nums text-muted-foreground">{pillar.percent}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className="dash-bar h-full rounded-full"
                      style={{ width: `${pillar.percent}%`, background: PILLAR_COLORS[index % PILLAR_COLORS.length] }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
}
