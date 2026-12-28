"use client";

import Link from "next/link";
import { FormEvent, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addDays,
  addMonths,
  addWeeks,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import {
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Layers3,
  Plus,
  Sparkles,
} from "lucide-react";
import { apiGet, apiSend } from "@/lib/api/client";
import { uniqueCalendarEvents } from "@/lib/topics/calendar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { ErrorNote, LoadingNote, SuccessNote, useAction } from "@/components/ui/feedback";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";

type CalendarView = "month" | "week" | "day" | "list";
type CalendarStatus = "published" | "pending" | "scheduled" | "planned";

interface CalendarEvent {
  id: string;
  topicId: string;
  date: string;
  title: string;
  pillarKey: string;
  pillarName: string;
  platforms: string[];
  status: CalendarStatus;
  publications: Array<{ _id: string; platform: string; scheduledFor: string; status: string }>;
}

interface CalendarPayload {
  stats: {
    scheduledTopics: number;
    published: number;
    publishedChangePct: number | null;
    pendingApproval: number;
    pillars: number;
  };
  pillars: Array<{ key: string; name: string; topicCount: number }>;
  events: CalendarEvent[];
  upcoming: Array<{ id: string; date: string; title: string; pillarKey: string; pillarName: string }>;
}

const VISIBLE_DAY_TOPICS = 1;
const STATUS_ORDER: Record<CalendarStatus, number> = {
  published: 0,
  pending: 1,
  scheduled: 2,
  planned: 3,
};

const PILLAR_TONES = [
  { bg: "bg-[#e8f1ff]", text: "text-[#1d4ed8]", dot: "bg-[#2563eb]" },
  { bg: "bg-[#fff4e8]", text: "text-[#c2410c]", dot: "bg-[#ea580c]" },
  { bg: "bg-[#f3eefe]", text: "text-[#6d28d9]", dot: "bg-[#7c3aed]" },
  { bg: "bg-[#fdecec]", text: "text-[#b91c1c]", dot: "bg-[#dc2626]" },
  { bg: "bg-[#fce7f3]", text: "text-[#be185d]", dot: "bg-[#db2777]" },
  { bg: "bg-[#e9f9ef]", text: "text-[#15803d]", dot: "bg-[#16a34a]" },
  { bg: "bg-[#e0f7f5]", text: "text-[#0f766e]", dot: "bg-[#0d9488]" },
];

function toneFor(key: string, pillars: Array<{ key: string }>) {
  const index = Math.max(0, pillars.findIndex((pillar) => pillar.key === key));
  return PILLAR_TONES[index % PILLAR_TONES.length];
}

function PlatformMark({ platform }: { platform: string }) {
  return (
    <span
      className={cn(
        "inline-flex size-4 items-center justify-center rounded-full text-[8px] font-bold text-white",
        platform === "linkedin" ? "bg-[#0a66c2]" : "bg-[#1877f2]",
      )}
    >
      {platform === "linkedin" ? "in" : "f"}
    </span>
  );
}

function StatusMark({ status }: { status: CalendarStatus }) {
  if (status === "published") return <CheckCircle2 className="size-3.5 text-emerald-500" />;
  if (status === "pending" || status === "scheduled") return <Clock3 className="size-3.5 text-[#2563eb]" />;
  return <span className="size-3 rounded-full border border-slate-300" />;
}

function EventCard({
  event,
  pillars,
  compact,
  onReschedule,
}: {
  event: CalendarEvent;
  pillars: Array<{ key: string }>;
  compact?: boolean;
  onReschedule?: (publicationId: string, scheduledFor: string) => void;
}) {
  const tone = toneFor(event.pillarKey, pillars);
  const scheduled = event.publications.find((item) => item.status === "scheduled");
  return (
    <div className={cn("rounded-lg", compact ? "space-y-1" : "space-y-1.5")}>
      <span className={cn("inline-flex max-w-full rounded-full px-1.5 py-0.5 text-[10px] leading-3 font-medium", tone.bg, tone.text)}>
        {event.pillarName}
      </span>
      <Link href="/dashboard/studio" className={cn("block font-medium text-[#10284a] hover:underline", compact ? "line-clamp-2 text-[11px] leading-4" : "text-sm")}>
        {event.title}
      </Link>
      <div className="flex items-center gap-1">
        {event.platforms.map((platform) => (
          <PlatformMark key={platform} platform={platform} />
        ))}
        <span className="ml-auto">
          <StatusMark status={event.status} />
        </span>
      </div>
      {!compact && scheduled && onReschedule ? (
        <button type="button" className="text-xs text-[#1d4ed8] underline" onClick={() => onReschedule(scheduled._id, scheduled.scheduledFor)}>
          Reschedule {scheduled.platform}
        </button>
      ) : null}
    </div>
  );
}

export default function CalendarPage() {
  const { clientId } = useClient();
  const queryClient = useQueryClient();
  const hydrated = useHydrated();
  const [view, setView] = useState<CalendarView>("month");
  const [cursor, setCursor] = useState(() => new Date());
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({ title: "", description: "", pillarKey: "", researchDate: "" });
  const action = useAction();

  const range = useMemo(() => {
    if (view === "day") {
      const start = cursor;
      return { start, end: addDays(start, 1), days: [start] };
    }
    if (view === "week") {
      const start = startOfWeek(cursor, { weekStartsOn: 1 });
      const end = addDays(endOfWeek(cursor, { weekStartsOn: 1 }), 1);
      return { start, end, days: eachDayOfInterval({ start, end: addDays(end, -1) }) };
    }
    const start = startOfWeek(startOfMonth(cursor), { weekStartsOn: 1 });
    const end = addDays(endOfWeek(endOfMonth(cursor), { weekStartsOn: 1 }), 1);
    return { start, end, days: eachDayOfInterval({ start, end: addDays(end, -1) }) };
  }, [cursor, view]);

  const monthKey = format(cursor, "yyyy-MM");
  const query = useQuery({
    queryKey: ["calendar", clientId, format(range.start, "yyyy-MM-dd"), format(range.end, "yyyy-MM-dd"), monthKey],
    enabled: Boolean(clientId),
    queryFn: () =>
      apiGet<CalendarPayload>(
        withClientId(
          `/api/calendar?from=${format(range.start, "yyyy-MM-dd")}&to=${format(range.end, "yyyy-MM-dd")}&month=${monthKey}`,
          clientId,
        ),
      ),
  });

  const pillars = query.data?.pillars ?? [];
  const events = useMemo(() => uniqueCalendarEvents(query.data?.events ?? []), [query.data?.events]);
  const upcoming = useMemo(() => uniqueCalendarEvents(query.data?.upcoming ?? []), [query.data?.upcoming]);
  const todayKey = hydrated ? format(new Date(), "yyyy-MM-dd") : "";
  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const event of events) {
      const list = map.get(event.date) ?? [];
      list.push(event);
      map.set(event.date, list);
    }
    for (const [day, list] of map) {
      map.set(
        day,
        [...list].sort(
          (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.title.localeCompare(b.title),
        ),
      );
    }
    return map;
  }, [events]);

  function shift(direction: -1 | 1) {
    if (view === "day") setCursor((current) => addDays(current, direction));
    else if (view === "week") setCursor((current) => addWeeks(current, direction));
    else setCursor((current) => addMonths(current, direction));
  }

  function reschedule(publicationId: string, scheduledFor: string) {
    const next = window.prompt("New date and time (YYYY-MM-DD HH:MM)", format(new Date(scheduledFor), "yyyy-MM-dd HH:mm"));
    if (!next) return;
    const when = new Date(next.replace(" ", "T"));
    if (Number.isNaN(when.getTime())) return;
    void action.run("move", async () => {
      await apiSend(withClientId("/api/publications", clientId), "PATCH", {
        publicationId,
        scheduledFor: when.toISOString(),
      });
      await query.refetch();
      return "Post moved.";
    });
  }

  function openAdd(day?: Date) {
    setForm({
      title: "",
      description: "",
      pillarKey: pillars[0]?.key ?? "",
      researchDate: format(day ?? cursor, "yyyy-MM-dd"),
    });
    setAddOpen(true);
  }

  function submitTopic(event: FormEvent) {
    event.preventDefault();
    void action.run("topic", async () => {
      await apiSend(withClientId("/api/topics", clientId), "POST", form);
      setAddOpen(false);
      await query.refetch();
      await queryClient.invalidateQueries({ queryKey: ["topics", clientId] });
      return "Topic added to the calendar.";
    });
  }

  const heading =
    view === "day" ? format(cursor, "d MMMM yyyy") : view === "week" ? `Week of ${format(range.start, "d MMMM yyyy")}` : format(cursor, "MMMM yyyy");
  const stats = query.data?.stats;
  const publishedHint =
    stats?.publishedChangePct == null
      ? "This month"
      : `${stats.publishedChangePct > 0 ? "↑" : stats.publishedChangePct < 0 ? "↓" : "→"} ${Math.abs(stats.publishedChangePct)}% vs last month`;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#10284a] dark:text-white">Editorial Calendar</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Plan, schedule and track professional and natural-voice reporter packages.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button className="h-9 rounded-full bg-[#10284a] px-4 text-white hover:bg-[#0c1f3a]" disabled={!clientId} onClick={() => openAdd()}>
            <Plus className="size-4" />
            Add Topic
          </Button>
          <Button
            variant="outline"
            className="h-9 rounded-full px-4"
            disabled={!clientId || action.pending !== null}
            onClick={() =>
              void action.run("generate", async () => {
                await apiSend(withClientId("/api/jobs", clientId), "POST");
                await query.refetch();
                return "Generation queued. New topics appear here when the workflow finishes.";
              })
            }
          >
            <Sparkles className="size-4" />
            {action.pending === "generate" ? "Queuing…" : "Generate with AI"}
          </Button>
        </div>
      </div>

      <ErrorNote error={query.error ?? action.error} />
      <SuccessNote message={action.message} />
      {clientId && query.isPending ? <LoadingNote label="Loading calendar…" /> : null}

      <div className="grid gap-3 sm:grid-cols-2 @5xl/main:grid-cols-4">
        {[
          { label: "Scheduled Topics", value: stats?.scheduledTopics ?? "—", hint: "This month", icon: CalendarDays, tone: "bg-[#e8f1ff] text-[#2563eb]" },
          { label: "Published", value: stats?.published ?? "—", hint: publishedHint, icon: CheckCircle2, tone: "bg-[#e9f9ef] text-[#16a34a]" },
          { label: "Pending Approval", value: stats?.pendingApproval ?? "—", hint: "Awaiting review", icon: Clock3, tone: "bg-[#e8f1ff] text-[#2563eb]" },
          { label: "Content Pillars", value: stats?.pillars ?? "—", hint: "Active pillars", icon: Layers3, tone: "bg-[#f3eefe] text-[#7c3aed]" },
        ].map((card) => (
          <div key={card.label} className="flex items-center gap-3 rounded-2xl border border-[#e7eef6] bg-white px-4 py-3 shadow-xs dark:border-border dark:bg-card">
            <div className={cn("flex size-10 items-center justify-center rounded-xl", card.tone)}>
              <card.icon className="size-5" />
            </div>
            <div>
              <div className="text-xs text-muted-foreground">{card.label}</div>
              <div className="text-2xl font-semibold tabular-nums text-[#10284a] dark:text-white">{card.value}</div>
              <div className={cn("text-[11px]", card.label === "Published" && (stats?.publishedChangePct ?? 0) > 0 ? "text-emerald-600" : "text-muted-foreground")}>
                {card.hint}
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="grid gap-4 @5xl/main:grid-cols-[minmax(0,1fr)_280px]">
        <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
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
              {(["month", "week", "day", "list"] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setView(key)}
                  className={cn(
                    "rounded-full px-3 py-1 text-xs font-medium capitalize",
                    view === key ? "bg-[#10284a] text-white" : "text-slate-600 hover:bg-white",
                  )}
                >
                  {key}
                </button>
              ))}
            </div>
          </div>

          {view === "list" ? (
            <div className="space-y-2">
              {query.isSuccess && events.filter((event) => event.date.startsWith(monthKey)).length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">No topics are planned for this month yet.</p>
              ) : (
                events
                  .filter((event) => event.date.startsWith(monthKey))
                  .map((event) => (
                    <div key={event.id} className="flex flex-wrap items-start gap-3 rounded-xl border border-[#e7eef6] p-3">
                      <div className="w-16 text-sm font-semibold text-[#10284a]">{format(new Date(`${event.date}T12:00:00`), "d MMM")}</div>
                      <div className="min-w-0 flex-1">
                        <EventCard event={event} pillars={pillars} onReschedule={reschedule} />
                      </div>
                    </div>
                  ))
              )}
            </div>
          ) : view === "day" ? (
            <div className="space-y-3">
              {(eventsByDay.get(format(cursor, "yyyy-MM-dd")) ?? []).map((event) => (
                <div key={event.id} className="rounded-xl border border-[#e7eef6] p-3">
                  <EventCard event={event} pillars={pillars} onReschedule={reschedule} />
                </div>
              ))}
              {query.isSuccess && (eventsByDay.get(format(cursor, "yyyy-MM-dd")) ?? []).length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">No topics planned for this day.</p>
              ) : null}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <div className="grid min-w-[720px] grid-cols-7 border-t border-l border-[#e7eef6]">
                {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => (
                  <div key={day} className="border-r border-b border-[#e7eef6] px-2 py-2 text-center text-xs font-medium text-muted-foreground">
                    {day}
                  </div>
                ))}
                {range.days.map((day) => {
                  const key = format(day, "yyyy-MM-dd");
                  const dayEvents = eventsByDay.get(key) ?? [];
                  const outside = view === "month" && !isSameMonth(day, cursor);
                  const isToday = key === todayKey;
                  return (
                    <div
                      key={key}
                      className={cn(
                        "min-h-32 border-r border-b border-[#e7eef6] p-1.5",
                        view === "week" && "min-h-56",
                        outside && "bg-[#f8fafc]",
                        isToday && "bg-[#f8fbff] ring-1 ring-inset ring-[#93c5fd]",
                      )}
                    >
                      <button
                        type="button"
                        className={cn(
                          "mb-1 flex size-6 items-center justify-center rounded-full text-xs font-medium",
                          isToday ? "bg-[#10284a] text-white" : outside ? "text-slate-400" : "text-[#10284a]",
                        )}
                        onClick={() => {
                          setCursor(day);
                          setView("day");
                        }}
                      >
                        {format(day, "d")}
                      </button>
                      <div className="space-y-2">
                        {dayEvents.slice(0, VISIBLE_DAY_TOPICS).map((event) => (
                          <EventCard key={event.id} event={event} pillars={pillars} compact />
                        ))}
                        {dayEvents.length > VISIBLE_DAY_TOPICS ? (
                          <button
                            type="button"
                            className="w-full rounded-md px-1 py-0.5 text-left text-[10px] font-medium text-[#1d4ed8] hover:bg-[#e8f1ff] hover:underline"
                            onClick={() => {
                              setCursor(day);
                              setView("day");
                            }}
                          >
                            View more
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <aside className="space-y-4">
          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm font-semibold">Content Pillars</div>
              <Link href="/dashboard/pillars" className="text-xs font-medium text-[#1d4ed8] hover:underline">
                Manage →
              </Link>
            </div>
            <ul className="space-y-2.5">
              {pillars.map((pillar) => {
                const tone = toneFor(pillar.key, pillars);
                return (
                  <li key={pillar.key} className="flex items-center gap-2 text-sm">
                    <span className={cn("size-2.5 rounded-full", tone.dot)} />
                    <span className="min-w-0 flex-1 truncate">{pillar.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {`${pillar.topicCount} topic${pillar.topicCount === 1 ? "" : "s"}`}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm font-semibold">Upcoming Topics</div>
              <button type="button" className="text-xs font-medium text-[#1d4ed8] hover:underline" onClick={() => setView("list")}>
                View all →
              </button>
            </div>
            <ul className="space-y-3">
              {upcoming.map((topic) => {
                const tone = toneFor(topic.pillarKey, pillars);
                const date = new Date(`${topic.date}T12:00:00`);
                return (
                  <li key={topic.id} className="flex gap-3">
                    <div className="w-10 text-center">
                      <div className="text-[10px] font-medium tracking-wide text-muted-foreground uppercase">{format(date, "EEE")}</div>
                      <div className="text-lg font-semibold text-[#10284a]">{format(date, "d")}</div>
                    </div>
                    <div className="min-w-0">
                      <div className="line-clamp-2 text-sm font-medium">{topic.title}</div>
                      <span className={cn("mt-1 inline-flex rounded-full px-1.5 py-0.5 text-[10px] font-medium", tone.bg, tone.text)}>
                        {topic.pillarName}
                      </span>
                    </div>
                  </li>
                );
              })}
              {query.isSuccess && upcoming.length === 0 ? (
                <li className="text-sm text-muted-foreground">No upcoming topics yet.</li>
              ) : null}
            </ul>
          </section>
        </aside>
      </div>

      <div className="flex flex-wrap gap-3 rounded-2xl border border-[#e7eef6] bg-white px-4 py-3 text-xs text-muted-foreground shadow-xs dark:border-border dark:bg-card">
        {pillars.map((pillar) => {
          const tone = toneFor(pillar.key, pillars);
          return (
            <span key={pillar.key} className="inline-flex items-center gap-1.5">
              <span className={cn("size-2 rounded-full", tone.dot)} />
              {pillar.name}
            </span>
          );
        })}
      </div>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={submitTopic} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Add Topic</DialogTitle>
              <DialogDescription>Place a topic on the editorial calendar for this client.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor="topic-title">Title</Label>
              <Input id="topic-title" value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} required minLength={4} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="topic-description">Description</Label>
              <Textarea
                id="topic-description"
                value={form.description}
                onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}
                required
                minLength={8}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="topic-pillar">Pillar</Label>
              <NativeSelect
                id="topic-pillar"
                className="w-full"
                value={form.pillarKey}
                onChange={(event) => setForm((current) => ({ ...current, pillarKey: event.target.value }))}
                required
              >
                {pillars.map((pillar) => (
                  <option key={pillar.key} value={pillar.key}>
                    {pillar.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="topic-date">Date</Label>
              <Input
                id="topic-date"
                type="date"
                value={form.researchDate}
                onChange={(event) => setForm((current) => ({ ...current, researchDate: event.target.value }))}
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={action.pending !== null}>
                {action.pending === "topic" ? "Saving…" : "Add Topic"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
