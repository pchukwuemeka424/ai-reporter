"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { addDays, addMonths, addWeeks, eachDayOfInterval, endOfMonth, endOfWeek, format, isSameMonth, startOfMonth, startOfWeek } from "date-fns";
import { AlertTriangle, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Clock3, Layers3, Loader2, Plus, Sparkles } from "lucide-react";
import { apiGet, apiSend } from "@/lib/api/client";
import { shiftDate, type DisplayStatus } from "@/lib/content/post-state";
import { Button } from "@/components/ui/button";
import { ErrorNote, LoadingNote, SuccessNote, useAction } from "@/components/ui/feedback";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { fallbackPolling } from "@/components/dashboard/live-context";
import { GeneratePostDialog, queuedMessage, type QueuedJob } from "@/components/dashboard/generate-post";
import { PostPanel } from "@/components/dashboard/post-panel";
import { formatPostDate, isRevising, PlatformMarks, sourceLabel, STATUS_STYLES, StatusBadge } from "@/components/dashboard/post-status";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";

type CalendarView = "month" | "week" | "day" | "list";

interface CalendarEvent {
  id: string;
  date: string;
  title: string;
  excerpt: string;
  pillarKey: string;
  pillarName: string;
  platforms: string[];
  status: DisplayStatus;
  postStatus: string;
  approvalSource: string | null;
  publishingStatus: string | null;
  error: string;
}

interface Generation {
  id: string;
  date: string;
  status: "generating" | "failed";
  error: string;
  canRetry: boolean;
}

interface CalendarPayload {
  today: string;
  stats: { posts: number; published: number; publishedChangePct: number | null; pendingApproval: number; pillars: number };
  pillars: Array<{ key: string; name: string; postCount: number }>;
  events: CalendarEvent[];
  upcoming: CalendarEvent[];
  generation: Generation[];
}

const CARD = "rounded-2xl border border-[#e7eef6] bg-white shadow-xs dark:border-border dark:bg-card";
const key = (day: Date) => format(day, "yyyy-MM-dd");

function EventCard({ event, compact, onOpen }: { event: CalendarEvent; compact?: boolean; onOpen: (id: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(event.id)}
      aria-label={`${event.title}, ${STATUS_STYLES[event.status].label}, ${formatPostDate(event.date)}`}
      className={cn("flex w-full flex-col gap-1.5 rounded-lg border text-left transition hover:shadow-sm", compact ? "p-1.5" : "p-3", STATUS_STYLES[event.status].card)}
    >
      <span className="flex flex-wrap items-center gap-1">
        <StatusBadge post={{ status: event.postStatus, approvalStatus: event.status === "published" ? "approved" : event.status }} compact={compact} />
        {event.error ? <AlertTriangle className="size-3 text-amber-600" aria-label="Needs attention" /> : null}
      </span>
      <span className={cn("font-medium break-words text-[#10284a] dark:text-white", compact ? "line-clamp-3 text-[11px] leading-4" : "text-sm")}>{event.title}</span>
      {!compact ? <span className="line-clamp-2 text-sm text-muted-foreground">{event.excerpt}</span> : null}
      <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <PlatformMarks post={event} />
        {!compact ? <span>{event.pillarName}</span> : null}
        {!compact && event.approvalSource ? <span>Approved via {sourceLabel(event.approvalSource)}</span> : null}
      </span>
    </button>
  );
}

export default function CalendarPage() {
  const { clientId } = useClient();
  const hydrated = useHydrated();
  const [view, setView] = useState<CalendarView>("month");
  const [cursor, setCursor] = useState(() => new Date());
  const [openId, setOpenId] = useState<string | null>(null);
  const [generate, setGenerate] = useState<{ date?: string } | null>(null);
  const [notice, setNotice] = useState("");
  const action = useAction();

  const range = useMemo(() => {
    if (view === "day") return { start: cursor, end: addDays(cursor, 1), days: [cursor] };
    const start = startOfWeek(view === "week" ? cursor : startOfMonth(cursor), { weekStartsOn: 1 });
    const end = addDays(endOfWeek(view === "week" ? cursor : endOfMonth(cursor), { weekStartsOn: 1 }), 1);
    return { start, end, days: eachDayOfInterval({ start, end: addDays(end, -1) }) };
  }, [cursor, view]);

  const monthKey = format(cursor, "yyyy-MM");
  const query = useQuery({
    queryKey: ["calendar", clientId, key(range.start), key(range.end), monthKey],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<CalendarPayload>(withClientId(`/api/calendar?from=${key(range.start)}&to=${key(range.end)}&month=${monthKey}`, clientId)),
    refetchInterval: (current) =>
      fallbackPolling(
        current.state.data?.generation.some((job) => job.status === "generating") || current.state.data?.events.some((event) => isRevising(event.postStatus))
          ? 5000
          : false,
      ),
  });

  const pillars = query.data?.pillars ?? [];
  const events = useMemo(() => query.data?.events ?? [], [query.data?.events]);
  const upcoming = query.data?.upcoming ?? [];
  const generation = query.data?.generation ?? [];
  const today = query.data?.today ?? (hydrated ? key(new Date()) : "");
  const byDay = useMemo(() => new Map(events.map((event) => [event.date, event])), [events]);
  const generating = new Set(generation.filter((job) => job.status === "generating").map((job) => job.date));
  const canGenerate = (day: string) => Boolean(today) && day >= today && day <= shiftDate(today, 90) && !byDay.has(day) && !generating.has(day);

  function shift(direction: -1 | 1) {
    setCursor((current) => (view === "day" ? addDays(current, direction) : view === "week" ? addWeeks(current, direction) : addMonths(current, direction)));
  }

  function startGenerating(date?: string) {
    setNotice("");
    setGenerate({ date });
  }

  function retry(date: string) {
    setNotice("");
    void action.run(date, async () => {
      const job = await apiSend<QueuedJob>(withClientId("/api/jobs", clientId), "POST", { date });
      await query.refetch();
      setNotice(queuedMessage(job));
    });
  }

  const heading = view === "day" ? format(cursor, "d MMMM yyyy") : view === "week" ? `Week of ${format(range.start, "d MMMM yyyy")}` : format(cursor, "MMMM yyyy");
  const stats = query.data?.stats;
  const change = stats?.publishedChangePct;
  const publishedHint = change == null ? "This month" : `${change > 0 ? "↑" : change < 0 ? "↓" : "→"} ${Math.abs(change)}% vs last month`;
  const monthEvents = events.filter((event) => event.date.startsWith(monthKey));
  const dayEvent = byDay.get(key(cursor));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#10284a] dark:text-white">Editorial Calendar</h1>
          <p className="mt-1 text-sm text-muted-foreground">One post per day, shared by LinkedIn and Facebook.</p>
        </div>
        <Button className="h-9 rounded-full bg-[#10284a] px-4 text-white hover:bg-[#0c1f3a]" disabled={!clientId} onClick={() => startGenerating()}>
          <Sparkles className="size-4" />
          Generate post
        </Button>
      </div>

      <ErrorNote error={query.error ?? action.error} />
      <SuccessNote message={notice} />
      {clientId && query.isPending ? <LoadingNote label="Loading calendar…" /> : null}

      {generation.length ? (
        <section aria-label="Generation activity" className={cn(CARD, "divide-y px-4 py-1")}>
          {generation.map((job) => (
            <div key={job.id} className="flex flex-wrap items-start gap-3 py-2.5 text-sm">
              {job.status === "generating" ? <Loader2 className="mt-0.5 size-4 animate-spin text-blue-600" /> : <AlertTriangle className="mt-0.5 size-4 text-amber-600" />}
              <div className="min-w-0 flex-1">
                <div className="font-medium">
                  {job.status === "generating" ? `Generating a post for ${formatPostDate(job.date)}` : `No post was saved for ${formatPostDate(job.date)}`}
                </div>
                {job.error ? <p className="line-clamp-3 text-xs break-words text-muted-foreground" title={job.error}>{job.error}</p> : null}
              </div>
              {job.status === "failed" && job.canRetry ? (
                <Button size="sm" variant="outline" disabled={action.pending !== null} onClick={() => retry(job.date)}>
                  {action.pending === job.date ? "Starting…" : "Try again"}
                </Button>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 @5xl/main:grid-cols-4">
        {[
          { label: "Posts", value: stats?.posts ?? "—", hint: "This month", icon: CalendarDays, tone: "bg-[#e8f1ff] text-[#2563eb]" },
          { label: "Published", value: stats?.published ?? "—", hint: publishedHint, icon: CheckCircle2, tone: "bg-[#e9f9ef] text-[#16a34a]" },
          { label: "Pending Approval", value: stats?.pendingApproval ?? "—", hint: "Awaiting review", icon: Clock3, tone: "bg-amber-100 text-amber-700" },
          { label: "Categories", value: stats?.pillars ?? "—", hint: "Active categories", icon: Layers3, tone: "bg-[#f3eefe] text-[#7c3aed]" },
        ].map((card) => (
          <div key={card.label} className={cn(CARD, "flex items-center gap-3 px-4 py-3")}>
            <div className={cn("flex size-10 items-center justify-center rounded-xl", card.tone)}>
              <card.icon className="size-5" />
            </div>
            <div>
              <div className="text-xs text-muted-foreground">{card.label}</div>
              <div className="text-2xl font-semibold tabular-nums text-[#10284a] dark:text-white">{card.value}</div>
              <div className="text-[11px] text-muted-foreground">{card.hint}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="grid gap-4 @5xl/main:grid-cols-[minmax(0,1fr)_280px]">
        <section className={cn(CARD, "min-w-0 self-start p-4")}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Button variant="outline" size="icon" className="size-8 rounded-full" onClick={() => shift(-1)} aria-label="Previous">
                <ChevronLeft className="size-4" />
              </Button>
              <Button variant="outline" size="icon" className="size-8 rounded-full" onClick={() => shift(1)} aria-label="Next">
                <ChevronRight className="size-4" />
              </Button>
              <button type="button" className="text-base font-semibold text-[#10284a] dark:text-white" onClick={() => setCursor(new Date())}>
                {heading}
              </button>
            </div>
            <div className="flex rounded-full bg-[#f4f7fb] p-1">
              {(["month", "week", "day", "list"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setView(option)}
                  className={cn("rounded-full px-3 py-1 text-xs font-medium capitalize", view === option ? "bg-[#10284a] text-white" : "text-slate-600 hover:bg-white")}
                >
                  {option}
                </button>
              ))}
            </div>
          </div>

          {view === "list" ? (
            <div className="space-y-2">
              {query.isSuccess && monthEvents.length === 0 ? <p className="py-10 text-center text-sm text-muted-foreground">No posts this month.</p> : null}
              {monthEvents.map((event) => (
                <div key={event.id} className="flex items-start gap-3">
                  <div className="w-16 shrink-0 pt-3 text-sm font-semibold text-[#10284a] dark:text-white">{formatPostDate(event.date, "d MMM")}</div>
                  <EventCard event={event} onOpen={setOpenId} />
                </div>
              ))}
            </div>
          ) : view === "day" ? (
            dayEvent ? (
              <EventCard event={dayEvent} onOpen={setOpenId} />
            ) : query.isSuccess ? (
              <div className="flex flex-col items-center gap-3 py-10 text-sm text-muted-foreground">
                <p>{generating.has(key(cursor)) ? "A post is being generated for this day." : "No post for this day."}</p>
                {canGenerate(key(cursor)) ? (
                  <Button variant="outline" onClick={() => startGenerating(key(cursor))}>
                    <Plus /> Generate for this day
                  </Button>
                ) : null}
              </div>
            ) : null
          ) : (
            <div className="overflow-x-auto">
              <div className="grid min-w-[720px] grid-cols-7 border-t border-l border-[#e7eef6] dark:border-border">
                {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => (
                  <div key={day} className="border-r border-b border-[#e7eef6] px-2 py-2 text-center text-xs font-medium text-muted-foreground dark:border-border">
                    {day}
                  </div>
                ))}
                {range.days.map((day) => {
                  const dayKey = key(day);
                  const event = byDay.get(dayKey);
                  const outside = view === "month" && !isSameMonth(day, cursor);
                  const isToday = dayKey === today;
                  return (
                    <div
                      key={dayKey}
                      className={cn(
                        "group min-h-32 min-w-0 border-r border-b border-[#e7eef6] p-1.5 dark:border-border",
                        view === "week" && "min-h-56",
                        outside && "bg-[#f8fafc] dark:bg-muted/30",
                        isToday && "bg-[#f8fbff] ring-1 ring-[#93c5fd] ring-inset dark:bg-muted/50",
                      )}
                    >
                      <div className="mb-1 flex items-center justify-between">
                        <button
                          type="button"
                          aria-label={`Open ${format(day, "d MMMM")}`}
                          className={cn("flex size-6 items-center justify-center rounded-full text-xs font-medium", isToday ? "bg-[#10284a] text-white" : outside ? "text-slate-400" : "text-[#10284a] dark:text-white")}
                          onClick={() => {
                            setCursor(day);
                            setView("day");
                          }}
                        >
                          {format(day, "d")}
                        </button>
                        {canGenerate(dayKey) ? (
                          <button
                            type="button"
                            aria-label={`Generate a post for ${format(day, "d MMMM")}`}
                            className="rounded-md p-1 text-muted-foreground opacity-40 group-hover:opacity-100 hover:bg-muted focus-visible:opacity-100"
                            onClick={() => startGenerating(dayKey)}
                          >
                            <Plus className="size-3.5" />
                          </button>
                        ) : null}
                      </div>
                      {event ? <EventCard event={event} compact onOpen={setOpenId} /> : null}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="mt-3 flex flex-wrap gap-2">
            {(Object.keys(STATUS_STYLES) as DisplayStatus[]).map((status) => {
              const { label, badge, icon: Icon } = STATUS_STYLES[status];
              return (
                <span key={status} className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", badge)}>
                  <Icon className="size-3" />
                  {label}
                </span>
              );
            })}
          </div>
        </section>

        <aside className="space-y-4">
          <section className={cn(CARD, "p-4")}>
            <div className="mb-3 text-sm font-semibold">Upcoming posts</div>
            <ul className="space-y-3">
              {upcoming.map((event) => (
                <li key={event.id}>
                  <button type="button" className="flex w-full gap-3 text-left hover:opacity-80" onClick={() => setOpenId(event.id)}>
                    <span className="w-10 shrink-0 text-center">
                      <span className="block text-[10px] font-medium tracking-wide text-muted-foreground uppercase">{formatPostDate(event.date, "EEE")}</span>
                      <span className="block text-lg font-semibold text-[#10284a] dark:text-white">{formatPostDate(event.date, "d")}</span>
                    </span>
                    <span className="min-w-0 space-y-1">
                      <span className="line-clamp-2 text-sm font-medium">{event.title}</span>
                      <StatusBadge post={{ status: event.postStatus, approvalStatus: event.status }} compact />
                    </span>
                  </button>
                </li>
              ))}
              {query.isSuccess && upcoming.length === 0 ? <li className="text-sm text-muted-foreground">No upcoming posts.</li> : null}
            </ul>
          </section>

          <section className={cn(CARD, "p-4")}>
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm font-semibold">Categories</div>
              <Link href="/dashboard/pillars" className="text-xs font-medium text-[#1d4ed8] hover:underline">
                Manage →
              </Link>
            </div>
            <ul className="space-y-2">
              {[...pillars].sort((a, b) => b.postCount - a.postCount).map((pillar) => (
                <li key={pillar.key} className="flex items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 truncate" title={pillar.name}>{pillar.name}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">{`${pillar.postCount} post${pillar.postCount === 1 ? "" : "s"}`}</span>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>

      <PostPanel
        clientId={clientId}
        postId={openId}
        today={today}
        onClose={() => setOpenId(null)}
        onDeleted={(message) => {
          setOpenId(null);
          setNotice(message);
        }}
      />
      <GeneratePostDialog
        clientId={clientId}
        open={generate !== null}
        onOpenChange={(open) => !open && setGenerate(null)}
        date={generate?.date}
        today={today}
        pillars={pillars}
        onQueued={setNotice}
      />
    </div>
  );
}
