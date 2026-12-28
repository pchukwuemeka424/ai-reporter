"use client";

import Link from "next/link";
import { FormEvent, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import {
  Cpu,
  ExternalLink,
  FileText,
  Info,
  Layers3,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Shield,
  Target,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ErrorNote, LoadingNote, SuccessNote, useAction } from "@/components/ui/feedback";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";

type ResearchTab = "latest" | "business" | "ai" | "safety" | "registry";
type SortKey = "newest" | "oldest" | "title" | "publisher";

const PAGE_SIZE = 8;

interface ResearchItem {
  id: string;
  title: string;
  publisher: string;
  url: string;
  summary: string;
  verificationStatus: string;
  reliability: string;
  retrievedAt: string;
  publishedAt?: string;
  categories: string[];
  tags: string[];
}

interface ResearchPayload {
  sources: ResearchItem[];
  registry: Array<{ _id: string; name: string; publisher: string; url: string; enabled: boolean; lastError?: string }>;
  topics: Array<{
    id: string;
    title: string;
    pillarKey: string;
    pillarName: string;
    scores?: { total?: number };
  }>;
  stats: {
    newDevelopments: number;
    newToday: number;
    aiSecurityUpdates: number;
    aiToday: number;
    safetyUpdates: number;
    verifiedSources: number;
    sourcesEnabled: number;
    sourcesDisabled: number;
    topicOpportunities: number;
  };
}

const TABS: Array<{ key: ResearchTab; label: string; icon: typeof Radio }> = [
  { key: "latest", label: "Latest Evidence", icon: Radio },
  { key: "ai", label: "AI Attacker & LLM Risk", icon: Cpu },
  { key: "business", label: "Business AI Risk", icon: Target },
  { key: "safety", label: "Deepfake, Schools & Safety", icon: Shield },
  { key: "registry", label: "Source Registry", icon: Layers3 },
];

const INTEL_SORT_TABS: Array<{ key: SortKey; label: string }> = [
  { key: "newest", label: "Newest" },
  { key: "oldest", label: "Oldest" },
  { key: "title", label: "Title A–Z" },
  { key: "publisher", label: "Publisher" },
];

const REGISTRY_SORT_TABS: Array<{ key: SortKey; label: string }> = [
  { key: "title", label: "Name A–Z" },
  { key: "oldest", label: "Name Z–A" },
  { key: "publisher", label: "Publisher" },
  { key: "newest", label: "Enabled first" },
];

const PILLAR_TONES: Record<string, string> = {
  "ai-attacker-tradecraft": "bg-[#fdecec] text-[#b91c1c]",
  "uncensored-ai-phishing": "bg-[#e8f1ff] text-[#1d4ed8]",
  "deepfake-image-ai": "bg-[#f3eefe] text-[#6d28d9]",
  "business-ai-risk": "bg-[#fff4e8] text-[#c2410c]",
  "schools-and-children": "bg-[#e9f9ef] text-[#15803d]",
  "ai-agents-everyday": "bg-[#e9f9ef] text-[#15803d]",
  "vibe-coding-security": "bg-[#e0f7f5] text-[#0f766e]",
};

const SHORT_PILLARS: Record<string, string> = {
  "ai-attacker-tradecraft": "Attacker AI",
  "uncensored-ai-phishing": "Phishing",
  "deepfake-image-ai": "Deepfake",
  "business-ai-risk": "Business",
  "schools-and-children": "Schools",
  "ai-agents-everyday": "AI Agents",
  "vibe-coding-security": "Vibe Coding",
};

const SOURCE_MARKS: Record<string, string> = {
  "NIST NVD": "bg-[#1d4ed8]",
  CISA: "bg-[#0f766e]",
  BleepingComputer: "bg-[#ea580c]",
  Microsoft: "bg-[#2563eb]",
  OpenAI: "bg-[#111827]",
  Google: "bg-[#16a34a]",
  NCSC: "bg-[#10284a]",
  ENISA: "bg-[#7c3aed]",
  "CERT-EU": "bg-[#0369a1]",
};

function tagTone(tag: string) {
  if (tag === "AI Security") return "bg-[#f3eefe] text-[#6d28d9]";
  if (tag === "Online Safety") return "bg-[#fff4e8] text-[#c2410c]";
  if (tag === "Business Risk") return "bg-[#e8f1ff] text-[#1d4ed8]";
  if (tag === "Official") return "bg-[#e9f9ef] text-[#15803d]";
  return "bg-[#eef4ff] text-[#1d4ed8]";
}

function Thumb({ item }: { item: ResearchItem }) {
  const tone = item.categories.includes("ai")
    ? "from-[#1d4ed8] to-[#312e81]"
    : item.categories.includes("safety")
      ? "from-[#7c3aed] to-[#1e1b4b]"
      : item.categories.includes("business")
        ? "from-[#c2410c] to-[#7c2d12]"
        : "from-[#0f766e] to-[#134e4a]";
  const Icon = item.categories.includes("ai") ? Cpu : FileText;
  return (
    <div className={cn("flex size-[92px] shrink-0 items-center justify-center rounded-xl bg-linear-to-br text-white", tone)}>
      <Icon className="size-8 opacity-90" />
    </div>
  );
}

function SourceMark({ publisher }: { publisher: string }) {
  return (
    <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-lg text-[10px] font-semibold text-white", SOURCE_MARKS[publisher] ?? "bg-[#1d4ed8]")}>
      {publisher.slice(0, 2).toUpperCase()}
    </span>
  );
}

function itemTimestamp(item: ResearchItem) {
  return new Date(item.publishedAt || item.retrievedAt).getTime();
}

function compareText(left: string, right: string) {
  return left.localeCompare(right, undefined, { sensitivity: "base" });
}

function pageWindow(currentPage: number, pageCount: number) {
  const size = Math.min(5, pageCount);
  const start = Math.max(1, Math.min(currentPage - 2, pageCount - size + 1));
  return Array.from({ length: size }, (_, index) => start + index);
}

function PaginationBar({
  total,
  page,
  pageCount,
  noun,
  onPage,
}: {
  total: number;
  page: number;
  pageCount: number;
  noun: string;
  onPage: (page: number) => void;
}) {
  const start = total ? (page - 1) * PAGE_SIZE + 1 : 0;
  const end = Math.min(page * PAGE_SIZE, total);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e7eef6] bg-white px-3 py-2 text-xs text-muted-foreground shadow-xs dark:border-border dark:bg-card">
      <div>{total ? `Showing ${start}–${end} of ${total} ${noun}` : `Showing 0 ${noun}`}</div>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="sm" className="h-8 rounded-full" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Prev
        </Button>
        {pageWindow(page, pageCount).map((number) => (
          <Button
            key={number}
            variant={number === page ? "default" : "outline"}
            size="sm"
            className={cn("h-8 min-w-8 rounded-full", number === page && "bg-[#10284a] text-white hover:bg-[#0c1f3a]")}
            onClick={() => onPage(number)}
          >
            {number}
          </Button>
        ))}
        <Button variant="outline" size="sm" className="h-8 rounded-full" disabled={page >= pageCount} onClick={() => onPage(page + 1)}>
          Next
        </Button>
      </div>
    </div>
  );
}

export default function ResearchPage() {
  const { clientId } = useClient();
  const hydrated = useHydrated();
  const [tab, setTab] = useState<ResearchTab>("latest");
  const [sort, setSort] = useState<SortKey>("newest");
  const [page, setPage] = useState(1);
  const [queryText, setQueryText] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [form, setForm] = useState({ name: "", publisher: "", url: "" });
  const action = useAction();
  const query = useQuery({
    queryKey: ["research", clientId],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<ResearchPayload>(withClientId("/api/research", clientId)),
  });

  const stats = query.data?.stats;
  const needle = queryText.trim().toLowerCase();
  const sortTabs = tab === "registry" ? REGISTRY_SORT_TABS : INTEL_SORT_TABS;
  const items = useMemo(() => {
    const source = query.data?.sources ?? [];
    const next = source.filter((item) => {
      if (tab !== "latest" && tab !== "registry" && !item.categories.includes(tab)) return false;
      if (!needle) return true;
      return `${item.title} ${item.summary} ${item.publisher}`.toLowerCase().includes(needle);
    });
    next.sort((left, right) => {
      if (sort === "title") return compareText(left.title, right.title);
      if (sort === "publisher") return compareText(left.publisher, right.publisher) || compareText(left.title, right.title);
      const delta = itemTimestamp(left) - itemTimestamp(right);
      return sort === "oldest" ? delta : -delta;
    });
    return next;
  }, [needle, query.data?.sources, sort, tab]);

  const registry = useMemo(() => {
    const next = (query.data?.registry ?? []).filter((source) =>
      needle ? `${source.name} ${source.publisher}`.toLowerCase().includes(needle) : true,
    );
    next.sort((left, right) => {
      if (sort === "publisher") return compareText(left.publisher, right.publisher) || compareText(left.name, right.name);
      if (sort === "oldest") return compareText(right.name, left.name);
      if (sort === "newest") {
        if (left.enabled !== right.enabled) return left.enabled ? -1 : 1;
        return compareText(left.name, right.name);
      }
      return compareText(left.name, right.name);
    });
    return next;
  }, [needle, query.data?.registry, sort]);

  const listLength = tab === "registry" ? registry.length : items.length;
  const pageCount = Math.max(1, Math.ceil(listLength / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visibleItems = items.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const visibleRegistry = registry.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  function refresh() {
    void action.run("refresh", async () => {
      const result = await apiSend<{ refreshed: number }>(withClientId("/api/research", clientId), "POST", { action: "refresh" });
      await query.refetch();
      return `Refreshed ${result.refreshed} intelligence items.`;
    });
  }

  function addSource(event: FormEvent) {
    event.preventDefault();
    void action.run("source", async () => {
      await apiSend(withClientId("/api/research", clientId), "POST", { action: "add-source", ...form });
      setAddOpen(false);
      setForm({ name: "", publisher: "", url: "" });
      await query.refetch();
      return "Source added to the registry.";
    });
  }

  function toggleSource(id: string, enabled: boolean) {
    void action.run("toggle", async () => {
      await apiSend(withClientId("/api/research", clientId), "PATCH", { id, enabled });
      await query.refetch();
      return enabled ? "Source enabled." : "Source disabled.";
    });
  }

  function changeTab(next: ResearchTab) {
    setTab(next);
    setPage(1);
    if (next === "registry" && (sort === "newest" || sort === "oldest")) setSort("title");
  }

  function changeSort(next: SortKey) {
    setSort(next);
    setPage(1);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#10284a] dark:text-white">Desk Evidence</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Source material for original AI-risk reporting. Headlines here are evidence, not the story.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="h-9 rounded-full px-4" disabled={!clientId || action.pending !== null} onClick={refresh}>
            <RefreshCw className={cn("size-4", action.pending === "refresh" && "animate-spin")} />
            {action.pending === "refresh" ? "Refreshing…" : "Refresh"}
          </Button>
          <Button className="h-9 rounded-full bg-[#10284a] px-4 text-white hover:bg-[#0c1f3a]" disabled={!clientId} onClick={() => setAddOpen(true)}>
            <Plus className="size-4" />
            Add Source
          </Button>
        </div>
      </div>

      <ErrorNote error={query.error ?? action.error} />
      <SuccessNote message={action.message} />
      {clientId && query.isPending ? <LoadingNote label="Loading research…" /> : null}

      <div className="grid gap-3 sm:grid-cols-2 @3xl/main:grid-cols-5">
        {[
          { label: "New Developments", value: stats?.newDevelopments ?? "—", hint: stats ? `↑ ${stats.newToday} today` : "Last 7 days", icon: Layers3, tone: "bg-[#e8f1ff] text-[#2563eb]" },
          { label: "Safety & Schools", value: stats?.safetyUpdates ?? "—", hint: "Deepfake and child safety", icon: Shield, tone: "bg-[#fdecec] text-[#dc2626]" },
          { label: "AI Security Updates", value: stats?.aiSecurityUpdates ?? "—", hint: stats ? `↑ ${stats.aiToday} today` : "AI risk", icon: Cpu, tone: "bg-[#f3eefe] text-[#7c3aed]" },
          { label: "Verified Sources", value: stats?.verifiedSources ?? "—", hint: stats ? `${stats.sourcesEnabled} enabled, ${stats.sourcesDisabled} disabled` : "Registry", icon: FileText, tone: "bg-[#e8f1ff] text-[#2563eb]" },
          { label: "Topic Opportunities", value: stats?.topicOpportunities ?? "—", hint: "Scored & ready", icon: Target, tone: "bg-[#e9f9ef] text-[#16a34a]" },
        ].map((card) => (
          <div key={card.label} className="flex items-center gap-3 rounded-2xl border border-[#e7eef6] bg-white px-3 py-3 shadow-xs dark:border-border dark:bg-card">
            <div className={cn("flex size-10 items-center justify-center rounded-xl", card.tone)}>
              <card.icon className="size-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs text-muted-foreground">{card.label}</div>
              <div className="text-2xl leading-none font-semibold tabular-nums text-[#10284a] dark:text-white">{card.value}</div>
              <div className="mt-1 text-[11px] text-emerald-600">{card.hint}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-3 @4xl/main:flex-row @4xl/main:items-center @4xl/main:justify-between">
        <div className="flex flex-wrap gap-1 border-b border-[#e7eef6]">
          {TABS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => changeTab(item.key)}
              className={cn(
                "inline-flex h-10 items-center gap-2 border-b-2 px-3 text-sm font-medium",
                tab === item.key ? "border-[#10284a] text-[#10284a]" : "border-transparent text-slate-500 hover:text-[#10284a]",
              )}
            >
              <item.icon className="size-3.5" />
              {item.label}
            </button>
          ))}
        </div>
        <label className="relative block w-full @4xl/main:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={queryText}
            onChange={(event) => {
              setQueryText(event.target.value);
              setPage(1);
            }}
            placeholder="Search evidence and sources…"
            className="h-9 rounded-full bg-white pl-9"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-muted-foreground">Sort</span>
        {sortTabs.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => changeSort(item.key)}
            className={cn(
              "inline-flex h-8 items-center rounded-full px-3 text-xs font-medium",
              sort === item.key ? "bg-[#10284a] text-white" : "bg-white text-slate-600 ring-1 ring-[#e4ebf3] hover:bg-slate-50 dark:bg-card dark:text-slate-300 dark:ring-border",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="grid gap-4 @4xl/main:grid-cols-[minmax(0,1fr)_300px]">
        <section className="space-y-3">
          {tab === "registry" ? (
            <div className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
              <ul className="space-y-2">
                {visibleRegistry.map((source) => (
                  <li key={source._id} className="flex items-center justify-between gap-3 rounded-xl border border-[#e7eef6] px-3 py-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <SourceMark publisher={source.publisher} />
                      <div>
                        <div className="text-sm font-medium">{source.name}</div>
                        <div className="text-xs text-muted-foreground">{source.publisher}</div>
                        {source.lastError ? <div className="text-xs text-destructive">{source.lastError}</div> : null}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", source.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500")}>
                        {source.enabled ? "Enabled" : "Disabled"}
                      </span>
                      <a href={source.url} target="_blank" rel="noreferrer" className="text-[#1d4ed8]" aria-label={`Open ${source.name}`}>
                        <ExternalLink className="size-4" />
                      </a>
                    </div>
                  </li>
                ))}
                {query.isSuccess && registry.length === 0 ? (
                  <li className="py-8 text-center text-sm text-muted-foreground">No sources match this search.</li>
                ) : null}
              </ul>
            </div>
          ) : (
            <>
              {visibleItems.map((item) => (
                <article key={item.id} className="flex gap-3 rounded-2xl border border-[#e7eef6] bg-white p-3 shadow-xs dark:border-border dark:bg-card">
                  <Thumb item={item} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <a href={item.url} target="_blank" rel="noreferrer" className="text-sm font-semibold text-[#10284a] hover:underline dark:text-white">
                        {item.title}
                      </a>
                      <a href={item.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-[#1d4ed8]">
                        {item.publisher}
                        <ExternalLink className="size-3" />
                      </a>
                    </div>
                    <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{item.summary}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {item.tags.map((tag) => (
                        <span key={tag} className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", tagTone(tag))}>
                          {tag}
                        </span>
                      ))}
                      <span className="ml-auto text-[11px] text-muted-foreground">
                        {hydrated ? formatDistanceToNow(new Date(item.publishedAt || item.retrievedAt), { addSuffix: true }) : ""}
                      </span>
                    </div>
                  </div>
                </article>
              ))}
              {query.isSuccess && items.length === 0 ? (
                <div className="rounded-2xl border border-[#e7eef6] bg-white px-4 py-12 text-center text-sm text-muted-foreground shadow-xs">
                  No intelligence items match this view yet. Refresh to pull the latest sources.
                </div>
              ) : null}
              {query.isSuccess ? (
                <PaginationBar
                  total={listLength}
                  page={currentPage}
                  pageCount={pageCount}
                  noun={listLength === 1 ? "item" : "items"}
                  onPage={setPage}
                />
              ) : null}
            </>
          )}
          {tab === "registry" && query.isSuccess ? (
            <PaginationBar
              total={listLength}
              page={currentPage}
              pageCount={pageCount}
              noun={listLength === 1 ? "source" : "sources"}
              onPage={setPage}
            />
          ) : null}
        </section>

        <aside className="space-y-4">
          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-[#10284a] dark:text-white">
                Topic Discovery Score
                <Info className="size-3.5 text-muted-foreground" />
              </div>
              <Link href="/dashboard/pillars" className="text-xs font-medium text-[#1d4ed8] hover:underline">
                View All →
              </Link>
            </div>
            <ul className="space-y-3">
              {(query.data?.topics ?? []).slice(0, 6).map((topic) => (
                <li key={topic.id} className="flex items-start gap-2">
                  <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full border-2 border-emerald-200 bg-[#e9f9ef] text-xs font-semibold text-emerald-700">
                    {topic.scores?.total ?? "—"}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="line-clamp-2 text-sm font-medium text-[#10284a] dark:text-white">{topic.title}</div>
                  </div>
                  <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-medium", PILLAR_TONES[topic.pillarKey] ?? "bg-[#eef4ff] text-[#1d4ed8]")}>
                    {SHORT_PILLARS[topic.pillarKey] ?? topic.pillarName}
                  </span>
                </li>
              ))}
              {query.isSuccess && (query.data?.topics.length ?? 0) === 0 ? (
                <li className="text-sm text-muted-foreground">No scored topics yet.</li>
              ) : null}
            </ul>
          </section>

          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-[#10284a] dark:text-white">
                <Info className="size-3.5 text-muted-foreground" />
                Source Registry
              </div>
              <button type="button" className="text-xs font-medium text-[#1d4ed8] hover:underline" onClick={() => setManageOpen(true)}>
                Manage Sources →
              </button>
            </div>
            <ul className="space-y-2.5">
              {(query.data?.registry ?? []).slice(0, 6).map((source) => (
                <li key={source._id} className="flex items-center gap-2 text-sm">
                  <SourceMark publisher={source.publisher} />
                  <span className="min-w-0 flex-1 truncate">{source.name}</span>
                  <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-medium", source.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500")}>
                    {source.enabled ? "Enabled" : "Disabled"}
                  </span>
                  <a href={source.url} target="_blank" rel="noreferrer" className="text-[#1d4ed8]" aria-label={`Open ${source.name}`}>
                    <ExternalLink className="size-3.5" />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={addSource} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Add Source</DialogTitle>
              <DialogDescription>Add an RSS feed to the research registry.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor="source-name">Name</Label>
              <Input id="source-name" value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} required />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="source-publisher">Publisher</Label>
              <Input id="source-publisher" value={form.publisher} onChange={(event) => setForm((current) => ({ ...current, publisher: event.target.value }))} required />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="source-url">RSS URL</Label>
              <Input id="source-url" type="url" value={form.url} onChange={(event) => setForm((current) => ({ ...current, url: event.target.value }))} required />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={action.pending !== null}>
                {action.pending === "source" ? "Saving…" : "Add Source"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={manageOpen} onOpenChange={setManageOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Manage Sources</DialogTitle>
            <DialogDescription>Enable or disable feeds used for intelligence discovery.</DialogDescription>
          </DialogHeader>
          <ul className="max-h-80 space-y-2 overflow-y-auto">
            {(query.data?.registry ?? []).map((source) => (
              <li key={source._id} className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2">
                <div>
                  <div className="text-sm font-medium">{source.name}</div>
                  <div className="text-xs text-muted-foreground">{source.publisher}</div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={action.pending !== null}
                  onClick={() => toggleSource(source._id, !source.enabled)}
                >
                  {source.enabled ? "Disable" : "Enable"}
                </Button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}
