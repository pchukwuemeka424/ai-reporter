"use client";

import Link from "next/link";
import { FormEvent, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import {
  Bot,
  Brain,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock3,
  Code2,
  Cpu,
  Database,
  Layers3,
  MoreHorizontal,
  Plus,
  Shield,
  Users,
} from "lucide-react";
import { apiGet, apiSend } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ErrorNote, LoadingNote, SuccessNote, useAction } from "@/components/ui/feedback";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";

interface PillarRow {
  key: string;
  name: string;
  description: string;
  enabled: boolean;
  topics: string[];
  topicCount: number;
}

interface TopicRow {
  id: string;
  title: string;
  description: string;
  pillarKey: string;
  pillarName: string;
  status: string;
  topicStatus: string;
  researchDate?: string;
  createdAt?: string;
}

interface BoardPayload {
  stats: {
    contentPillars: number;
    totalTopics: number;
    topicsChangePct: number | null;
    topicsThisMonth: number;
    scheduledTopics: number;
    publishedTopics: number;
    publishedChangePct: number | null;
    pendingReview: number;
  };
  pillars: PillarRow[];
  recentTopics: TopicRow[];
  topics: TopicRow[];
  distribution: Array<{ key: string; name: string; count: number; percent: number }>;
  distributionTotal: number;
}

const PILLAR_TONES = [
  { bg: "bg-[#e8f1ff]", text: "text-[#1d4ed8]", color: "#2563eb" },
  { bg: "bg-[#e9f9ef]", text: "text-[#15803d]", color: "#16a34a" },
  { bg: "bg-[#f3eefe]", text: "text-[#6d28d9]", color: "#7c3aed" },
  { bg: "bg-[#fff4e8]", text: "text-[#c2410c]", color: "#ea580c" },
  { bg: "bg-[#fdecec]", text: "text-[#b91c1c]", color: "#dc2626" },
  { bg: "bg-[#e0f2fe]", text: "text-[#0369a1]", color: "#0284c7" },
  { bg: "bg-[#e0f7f5]", text: "text-[#0f766e]", color: "#0d9488" },
];

const PILLAR_ICONS: Record<string, typeof Cpu> = {
  "ai-attacker-tradecraft": Shield,
  "uncensored-ai-phishing": Brain,
  "deepfake-image-ai": Users,
  "business-ai-risk": Database,
  "schools-and-children": Users,
  "ai-agents-everyday": Bot,
  "vibe-coding-security": Code2,
};

function toneFor(key: string, pillars: Array<{ key: string }>) {
  const index = Math.max(0, pillars.findIndex((pillar) => pillar.key === key));
  return PILLAR_TONES[index % PILLAR_TONES.length];
}

function StatusPill({ status }: { status: string }) {
  if (status === "published") {
    return <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">Published</span>;
  }
  if (status === "approved") {
    return <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">Approved</span>;
  }
  if (status === "pending") {
    return <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">Pending</span>;
  }
  if (status === "drafted") {
    return <span className="rounded-full bg-[#e8f1ff] px-2 py-0.5 text-[11px] font-medium text-[#1d4ed8]">Drafted</span>;
  }
  if (status === "selected") {
    return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">Selected</span>;
  }
  return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">Discovered</span>;
}

function deltaHint(value: number | null, fallback: string) {
  if (value == null) return fallback;
  return `${value > 0 ? "↑" : value < 0 ? "↓" : "→"} ${Math.abs(value)}% vs last month`;
}

export default function PillarsPage() {
  const { clientId } = useClient();
  const hydrated = useHydrated();
  const action = useAction();
  const query = useQuery({
    queryKey: ["pillars-board", clientId],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<BoardPayload>(withClientId("/api/pillars/board", clientId)),
  });

  const [topicOpen, setTopicOpen] = useState(false);
  const [pillarOpen, setPillarOpen] = useState(false);
  const [orderOpen, setOrderOpen] = useState(false);
  const [allTopicsOpen, setAllTopicsOpen] = useState(false);
  const [editing, setEditing] = useState<PillarRow | null>(null);
  const [topicDetail, setTopicDetail] = useState<TopicRow | null>(null);
  const [order, setOrder] = useState<string[]>([]);
  const [topicForm, setTopicForm] = useState({ title: "", description: "", pillarKey: "", researchDate: "" });
  const [pillarForm, setPillarForm] = useState({ name: "", description: "" });

  const pillars = useMemo(() => query.data?.pillars ?? [], [query.data?.pillars]);
  const stats = query.data?.stats;
  const recentTopics = query.data?.recentTopics ?? [];
  const allTopics = query.data?.topics ?? recentTopics;
  const distribution = useMemo(() => query.data?.distribution ?? [], [query.data?.distribution]);
  const enabledPillars = pillars.filter((pillar) => pillar.enabled);

  const donut = useMemo(() => {
    const total = query.data?.distributionTotal ?? 0;
    if (!total) return "conic-gradient(#e2e8f0 0 100%)";
    let cursor = 0;
    const stops = distribution.map((item) => {
      const tone = toneFor(item.key, pillars);
      const start = cursor;
      cursor += (item.count / total) * 100;
      return `${tone.color} ${start}% ${cursor}%`;
    });
    return `conic-gradient(${stops.join(", ")})`;
  }, [distribution, pillars, query.data?.distributionTotal]);

  function openAddTopic() {
    setTopicForm({
      title: "",
      description: "",
      pillarKey: enabledPillars[0]?.key ?? "",
      researchDate: hydrated ? format(new Date(), "yyyy-MM-dd") : "",
    });
    setTopicOpen(true);
  }

  function submitTopic(event: FormEvent) {
    event.preventDefault();
    void action.run("topic", async () => {
      await apiSend(withClientId("/api/topics", clientId), "POST", topicForm);
      setTopicOpen(false);
      await query.refetch();
      return "Topic added.";
    });
  }

  function submitPillar(event: FormEvent) {
    event.preventDefault();
    void action.run("pillar", async () => {
      if (editing) {
        await apiSend("/api/pillars", "PATCH", {
          key: editing.key,
          name: pillarForm.name,
          description: pillarForm.description,
        });
      } else {
        await apiSend(withClientId("/api/pillars", clientId), "POST", pillarForm);
      }
      setPillarOpen(false);
      setEditing(null);
      await query.refetch();
      return editing ? "Pillar updated." : "Pillar added.";
    });
  }

  function togglePillar(pillar: PillarRow, enabled: boolean) {
    void action.run(`toggle-${pillar.key}`, async () => {
      await apiSend("/api/pillars", "PATCH", { key: pillar.key, enabled });
      await query.refetch();
      return enabled ? `${pillar.name} enabled.` : `${pillar.name} disabled.`;
    });
  }

  function openOrder() {
    setOrder(pillars.map((pillar) => pillar.key));
    setOrderOpen(true);
  }

  function moveOrder(index: number, direction: -1 | 1) {
    const next = [...order];
    const target = index + direction;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setOrder(next);
  }

  function saveOrder() {
    void action.run("order", async () => {
      await apiSend(withClientId("/api/pillars/board", clientId), "PATCH", { order });
      setOrderOpen(false);
      await query.refetch();
      return "Pillar order saved.";
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#10284a] dark:text-white">Topics & Pillars</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Editorial beats for original AI-risk reporting: attacker strategy, phishing, deepfakes, business danger, schools, and vibe coding.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="h-9 rounded-full px-4" disabled={!clientId} onClick={openAddTopic}>
            <Plus className="size-4" />
            Add Topic
          </Button>
          <Button
            className="h-9 rounded-full bg-[#10284a] px-4 text-white hover:bg-[#0c1f3a]"
            disabled={!clientId}
            onClick={() => {
              setEditing(null);
              setPillarForm({ name: "", description: "" });
              setPillarOpen(true);
            }}
          >
            <Plus className="size-4" />
            Add Pillar
          </Button>
        </div>
      </div>

      <ErrorNote error={query.error ?? action.error} />
      <SuccessNote message={action.message} />
      {clientId && query.isPending ? <LoadingNote label="Loading topics and pillars…" /> : null}

      <div className="grid gap-3 sm:grid-cols-2 @3xl/main:grid-cols-5">
        {[
          { label: "Content Pillars", value: stats?.contentPillars ?? "—", hint: "Active themes", icon: Layers3, tone: "bg-[#e8f1ff] text-[#2563eb]" },
          {
            label: "Total Topics",
            value: stats?.totalTopics ?? "—",
            hint: deltaHint(stats?.topicsChangePct ?? null, `${stats?.topicsThisMonth ?? 0} this month`),
            icon: CalendarDays,
            tone: "bg-[#e8f1ff] text-[#2563eb]",
          },
          { label: "Scheduled Topics", value: stats?.scheduledTopics ?? "—", hint: "Next 7 days", icon: CalendarDays, tone: "bg-[#f3eefe] text-[#7c3aed]" },
          {
            label: "Published Topics",
            value: stats?.publishedTopics ?? "—",
            hint: deltaHint(stats?.publishedChangePct ?? null, "This month"),
            icon: CheckCircle2,
            tone: "bg-[#e9f9ef] text-[#16a34a]",
          },
          { label: "Pending Review", value: stats?.pendingReview ?? "—", hint: "Awaiting approval", icon: Clock3, tone: "bg-[#e8f1ff] text-[#2563eb]" },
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

      <div className="grid gap-4 @4xl/main:grid-cols-[minmax(0,1fr)_320px]">
        <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-[#10284a] dark:text-white">
                <Layers3 className="size-4 text-[#2563eb]" />
                Content Pillars
              </div>
              <div className="text-xs text-muted-foreground">Core themes that guide topic discovery and content generation.</div>
            </div>
            <Button variant="outline" className="h-8 rounded-full px-3 text-xs" disabled={!pillars.length} onClick={openOrder}>
              Manage Order
            </Button>
          </div>
          <ul className="space-y-2">
            {pillars.map((pillar) => {
              const tone = toneFor(pillar.key, pillars);
              const Icon = PILLAR_ICONS[pillar.key] ?? Layers3;
              return (
                <li key={pillar.key} className="flex items-start gap-3 rounded-2xl border border-[#eef3f8] px-3 py-3">
                  <div className={cn("mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl", tone.bg, tone.text)}>
                    <Icon className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-[#10284a] dark:text-white">{pillar.name}</div>
                    <p className="mt-0.5 text-sm text-muted-foreground">{pillar.description}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="rounded-full bg-[#e8f1ff] px-2 py-0.5 text-[11px] font-medium text-[#1d4ed8]">
                      {pillar.topicCount} {pillar.topicCount === 1 ? "topic" : "topics"}
                    </span>
                    <Switch
                      checked={pillar.enabled}
                      disabled={action.pending !== null}
                      aria-label={`${pillar.enabled ? "Disable" : "Enable"} ${pillar.name}`}
                      onCheckedChange={(checked) => togglePillar(pillar, checked)}
                    />
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${pillar.name}`}>
                          <MoreHorizontal className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          onClick={() => {
                            setEditing(pillar);
                            setPillarForm({ name: pillar.name, description: pillar.description });
                            setPillarOpen(true);
                          }}
                        >
                          Edit pillar
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => togglePillar(pillar, !pillar.enabled)}>
                          {pillar.enabled ? "Disable pillar" : "Enable pillar"}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </li>
              );
            })}
            {query.isSuccess && pillars.length === 0 ? (
              <li className="py-8 text-center text-sm text-muted-foreground">No content pillars yet. Add one to start discovery.</li>
            ) : null}
          </ul>
        </section>

        <aside className="space-y-4">
          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#10284a] dark:text-white">
                <CalendarDays className="size-4 text-[#2563eb]" />
                Recent Topics
              </div>
              <button type="button" className="text-xs font-medium text-[#1d4ed8] hover:underline" onClick={() => setAllTopicsOpen(true)}>
                View All →
              </button>
            </div>
            <ul className="space-y-3">
              {recentTopics.map((topic) => {
                const tone = toneFor(topic.pillarKey, pillars);
                return (
                  <li key={topic.id} className="flex items-start gap-2">
                    <span className={cn("mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg text-[10px] font-semibold", tone.bg, tone.text)}>
                      {topic.pillarName.slice(0, 2).toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <button type="button" className="line-clamp-2 text-left text-sm font-medium text-[#10284a] hover:underline" onClick={() => setTopicDetail(topic)}>
                        {topic.title}
                      </button>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">
                        {topic.pillarName}
                        {hydrated && topic.researchDate ? ` · ${format(new Date(topic.researchDate), "d MMM yyyy")}` : ""}
                      </div>
                    </div>
                    <StatusPill status={topic.status} />
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="size-7" aria-label={`Actions for ${topic.title}`}>
                          <MoreHorizontal className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => setTopicDetail(topic)}>View topic</DropdownMenuItem>
                        <DropdownMenuItem asChild>
                          <Link href="/dashboard/calendar">Open calendar</Link>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </li>
                );
              })}
              {query.isSuccess && recentTopics.length === 0 ? (
                <li className="text-sm text-muted-foreground">No topics have been discovered yet.</li>
              ) : null}
            </ul>
          </section>

          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#10284a] dark:text-white">
                <Layers3 className="size-4 text-[#2563eb]" />
                Pillar Distribution (This Month)
              </div>
              <Link href="/dashboard/analytics" className="text-xs font-medium text-[#1d4ed8] hover:underline">
                View Analytics →
              </Link>
            </div>
            <div className="flex items-center gap-4">
              <div className="relative size-28 shrink-0 rounded-full" style={{ background: donut }}>
                <div className="absolute inset-5 flex flex-col items-center justify-center rounded-full bg-white text-center dark:bg-card">
                  <div className="text-lg font-semibold text-[#10284a] dark:text-white">{query.data?.distributionTotal ?? 0}</div>
                  <div className="text-[10px] text-muted-foreground">Topics</div>
                </div>
              </div>
              <ul className="min-w-0 flex-1 space-y-1.5">
                {distribution.map((item) => {
                  const tone = toneFor(item.key, pillars);
                  return (
                    <li key={item.key} className="flex items-center gap-2 text-[11px]">
                      <span className="size-2 rounded-full" style={{ background: tone.color }} />
                      <span className="min-w-0 flex-1 truncate text-[#10284a] dark:text-white">{item.name}</span>
                      <span className="tabular-nums text-muted-foreground">
                        {item.percent}% ({item.count})
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </section>
        </aside>
      </div>

      <Dialog open={topicOpen} onOpenChange={setTopicOpen}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={submitTopic} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Add Topic</DialogTitle>
              <DialogDescription>Add a topic to this client’s editorial pool.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor="topic-title">Title</Label>
              <Input id="topic-title" value={topicForm.title} onChange={(event) => setTopicForm((current) => ({ ...current, title: event.target.value }))} required minLength={4} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="topic-description">Description</Label>
              <Textarea
                id="topic-description"
                value={topicForm.description}
                onChange={(event) => setTopicForm((current) => ({ ...current, description: event.target.value }))}
                required
                minLength={8}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="topic-pillar">Pillar</Label>
              <NativeSelect
                id="topic-pillar"
                className="w-full"
                value={topicForm.pillarKey}
                onChange={(event) => setTopicForm((current) => ({ ...current, pillarKey: event.target.value }))}
                required
              >
                {enabledPillars.map((pillar) => (
                  <option key={pillar.key} value={pillar.key}>
                    {pillar.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="topic-date">Research date</Label>
              <Input
                id="topic-date"
                type="date"
                value={topicForm.researchDate}
                onChange={(event) => setTopicForm((current) => ({ ...current, researchDate: event.target.value }))}
              />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={action.pending !== null}>
                {action.pending === "topic" ? "Saving…" : "Add Topic"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={pillarOpen}
        onOpenChange={(open) => {
          setPillarOpen(open);
          if (!open) setEditing(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <form onSubmit={submitPillar} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>{editing ? "Edit Pillar" : "Add Pillar"}</DialogTitle>
              <DialogDescription>
                {editing ? "Update the name and description for this editorial theme." : "Create a content theme for topic discovery."}
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor="pillar-name">Name</Label>
              <Input id="pillar-name" value={pillarForm.name} onChange={(event) => setPillarForm((current) => ({ ...current, name: event.target.value }))} required minLength={2} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="pillar-description">Description</Label>
              <Textarea
                id="pillar-description"
                value={pillarForm.description}
                onChange={(event) => setPillarForm((current) => ({ ...current, description: event.target.value }))}
                required
                minLength={8}
              />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={action.pending !== null}>
                {action.pending === "pillar" ? "Saving…" : editing ? "Save Pillar" : "Add Pillar"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={orderOpen} onOpenChange={setOrderOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Manage Order</DialogTitle>
            <DialogDescription>Set the order used for this client’s editorial pillars.</DialogDescription>
          </DialogHeader>
          <ul className="space-y-2">
            {order.map((key, index) => {
              const pillar = pillars.find((item) => item.key === key);
              return (
                <li key={key} className="flex items-center justify-between rounded-xl border px-3 py-2">
                  <span className="text-sm font-medium">{pillar?.name ?? key}</span>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="icon" className="size-8" disabled={index === 0} onClick={() => moveOrder(index, -1)} aria-label={`Move ${pillar?.name ?? key} up`}>
                      <ChevronUp className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      disabled={index === order.length - 1}
                      onClick={() => moveOrder(index, 1)}
                      aria-label={`Move ${pillar?.name ?? key} down`}
                    >
                      <ChevronDown className="size-4" />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
          <DialogFooter>
            <Button onClick={saveOrder} disabled={action.pending !== null}>
              {action.pending === "order" ? "Saving…" : "Save Order"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={allTopicsOpen} onOpenChange={setAllTopicsOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Recent Topics</DialogTitle>
            <DialogDescription>Latest topics in this client’s editorial pool.</DialogDescription>
          </DialogHeader>
          <ul className="max-h-80 space-y-3 overflow-y-auto">
            {allTopics.map((topic) => (
              <li key={topic.id} className="flex items-start justify-between gap-3">
                <button type="button" className="text-left text-sm font-medium hover:underline" onClick={() => setTopicDetail(topic)}>
                  {topic.title}
                  <div className="text-xs font-normal text-muted-foreground">{topic.pillarName}</div>
                </button>
                <StatusPill status={topic.status} />
              </li>
            ))}
            {allTopics.length === 0 ? <li className="text-sm text-muted-foreground">No topics have been discovered yet.</li> : null}
          </ul>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(topicDetail)} onOpenChange={(open) => !open && setTopicDetail(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{topicDetail?.title ?? "Topic"}</DialogTitle>
            <DialogDescription>{topicDetail?.pillarName}</DialogDescription>
          </DialogHeader>
          {topicDetail ? (
            <div className="space-y-3 text-sm">
              <StatusPill status={topicDetail.status} />
              <p className="text-muted-foreground">{topicDetail.description}</p>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
