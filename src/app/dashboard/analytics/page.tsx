"use client";

import Link from "next/link";
import { FormEvent, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import {
  BarChart3,
  DollarSign,
  Download,
  Eye,
  FileText,
  Layers3,
  MoreHorizontal,
  MousePointerClick,
  Plus,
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorNote, LoadingNote, SuccessNote, useAction } from "@/components/ui/feedback";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";

type PlatformTab = "all" | "facebook" | "linkedin";

interface AnalyticsPayload {
  month: string;
  stats: {
    publishedPosts: number;
    publishedChangePct: number | null;
    engagement: number;
    engagementChangePct: number | null;
    reach: number;
    reachChangePct: number | null;
    engagementRate: number;
    engagementRateDelta: number | null;
    aiCostUsd: number;
    aiCostChangePct: number | null;
  };
  trend: Array<{ date: string; label: string; facebook: number; linkedin: number }>;
  platforms: Array<{ platform: "facebook" | "linkedin"; posts: number; engagement: number; reach: number; engagementRate: number }>;
  pillarPerformance: Array<{ key: string; name: string; count: number; percent: number }>;
  posts: Array<{
    id: string;
    title: string;
    pillarKey: string;
    pillarName: string;
    platform: "facebook" | "linkedin";
    platforms?: Array<"facebook" | "linkedin">;
    publishedAt?: string;
    engagement: number;
    reach: number;
    engagementRate: number;
    recorded: boolean;
  }>;
  topTopics: Array<{ title: string; engagement: number }>;
  usage: { tokens: number; costUsd: number; costPerPost: number; topModel: string; topModelShare: number };
  recordableDrafts: Array<{ id: string; platform: string; title: string; publishedAt?: string }>;
}

const PILLAR_COLORS = ["#2563eb", "#16a34a", "#ea580c", "#db2777", "#7c3aed", "#0891b2"];
const PILLAR_TONES = [
  "bg-[#e8f1ff] text-[#1d4ed8]",
  "bg-[#e9f9ef] text-[#15803d]",
  "bg-[#fff4e8] text-[#c2410c]",
  "bg-[#fdecec] text-[#b91c1c]",
  "bg-[#f3eefe] text-[#6d28d9]",
  "bg-[#e0f2fe] text-[#0369a1]",
];

function deltaHint(value: number | null, suffix: string, invert = false) {
  if (value == null) return "This month";
  const up = invert ? value < 0 : value > 0;
  const down = invert ? value > 0 : value < 0;
  return `${up ? "↑" : down ? "↓" : "→"} ${Math.abs(value)}${suffix} vs last month`;
}

function money(value: number) {
  return `$${value.toFixed(2)}`;
}

function monthRangeLabel(month: string, hydrated: boolean) {
  if (!hydrated || !/^\d{4}-\d{2}$/.test(month)) return "";
  const [year, monthNumber] = month.split("-").map(Number);
  const start = new Date(year, monthNumber - 1, 1);
  const last = new Date(year, monthNumber, 0);
  const today = new Date();
  const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
  const end = month === currentMonth ? today : last;
  return `${format(start, "d")} – ${format(end, "d MMM yyyy")}`;
}

function compact(value: number) {
  return value.toLocaleString("en-US");
}

function platformLabel(platform: string) {
  return platform === "linkedin" ? "LinkedIn" : "Facebook";
}

function postPlatforms(post: { platform: string; platforms?: string[] }): string[] {
  return post.platforms?.length ? post.platforms : [post.platform];
}

/** One shared post can be recorded separately for each platform. */
function recordKey(item: { id: string; platform: string }) {
  return `${item.id}:${item.platform}`;
}

function niceMax(value: number) {
  if (value <= 0) return 4;
  const exp = 10 ** Math.floor(Math.log10(value));
  const n = value / exp;
  const nice = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return nice * exp;
}

function TrendChart({ points }: { points: AnalyticsPayload["trend"] }) {
  const width = 520;
  const height = 180;
  const pad = 24;
  const max = niceMax(Math.max(0, ...points.flatMap((point) => [point.facebook, point.linkedin])));
  function pathFor(key: "facebook" | "linkedin") {
    return points
      .map((point, index) => {
        const x = pad + (index * (width - pad * 2)) / Math.max(points.length - 1, 1);
        const y = height - pad - (point[key] / max) * (height - pad * 2);
        return `${index === 0 ? "M" : "L"}${x},${y}`;
      })
      .join(" ");
  }
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-44 w-full">
      {[0, 0.25, 0.5, 0.75, 1].map((tick) => {
        const y = height - pad - tick * (height - pad * 2);
        return (
          <g key={tick}>
            <line x1={pad} x2={width - pad} y1={y} y2={y} stroke="#eef2f7" />
            <text x={4} y={y + 3} className="fill-slate-400 text-[9px]">
              {Math.round(max * tick)}
            </text>
          </g>
        );
      })}
      <path d={pathFor("facebook")} fill="none" stroke="#1877f2" strokeWidth="2.5" />
      <path d={pathFor("linkedin")} fill="none" stroke="#7c3aed" strokeWidth="2.5" />
    </svg>
  );
}

export default function AnalyticsPage() {
  const { clientId } = useClient();
  const hydrated = useHydrated();
  const action = useAction();
  const [month, setMonth] = useState("");
  const [tab, setTab] = useState<PlatformTab>("all");
  const [recordOpen, setRecordOpen] = useState(false);
  const [recordDraftId, setRecordDraftId] = useState("");
  const [topicsOpen, setTopicsOpen] = useState(false);
  const [detail, setDetail] = useState<AnalyticsPayload["posts"][number] | null>(null);
  const query = useQuery({
    queryKey: ["analytics", clientId, month],
    enabled: Boolean(clientId),
    queryFn: () =>
      apiGet<AnalyticsPayload>(withClientId(month ? `/api/analytics?month=${month}` : "/api/analytics", clientId)),
  });
  const selectedMonth = month || query.data?.month || "";
  const recordable = query.data?.recordableDrafts ?? [];
  const selectedRecord = recordable.find((item) => recordKey(item) === recordDraftId) ?? recordable.find((item) => item.id === recordDraftId) ?? recordable[0];

  const stats = query.data?.stats;
  const posts = useMemo(
    () => (query.data?.posts ?? []).filter((post) => tab === "all" || postPlatforms(post).includes(tab)),
    [query.data?.posts, tab],
  );
  const pillars = useMemo(() => query.data?.pillarPerformance ?? [], [query.data?.pillarPerformance]);
  const donut = useMemo(() => {
    if (!stats?.publishedPosts) return "conic-gradient(#e2e8f0 0 100%)";
    let cursor = 0;
    const stops = pillars.map((item, index) => {
      const start = cursor;
      cursor += item.percent;
      return `${PILLAR_COLORS[index % PILLAR_COLORS.length]} ${start}% ${cursor}%`;
    });
    return `conic-gradient(${stops.join(", ")})`;
  }, [pillars, stats?.publishedPosts]);

  function exportCsv() {
    const rows = [
      ["Title", "Pillar", "Platform", "Published On", "Engagement", "Reach", "Engagement Rate"],
      ...posts.map((post) => [
        post.title,
        post.pillarName,
        postPlatforms(post).join(" "), 
        post.publishedAt ?? "",
        String(post.engagement),
        String(post.reach),
        post.engagementRate.toFixed(2),
      ]),
    ];
    const blob = new Blob([rows.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(",")).join("\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `analytics-${selectedMonth || "month"}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void action.run("save", async () => {
      await apiSend(withClientId("/api/analytics", clientId), "POST", {
        draftId: selectedRecord?.id ?? "",
        platform: String(form.get("platform")),
        publishedAt: String(form.get("publishedAt")),
        reactions: Number(form.get("reactions") || 0),
        comments: Number(form.get("comments") || 0),
        shares: Number(form.get("shares") || 0),
        impressions: Number(form.get("impressions") || 0),
        reach: Number(form.get("reach") || 0),
      });
      setRecordOpen(false);
      await query.refetch();
      return "Metrics saved.";
    });
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#10284a] dark:text-white">Analytics</h1>
          <p className="mt-1 text-sm text-muted-foreground">Track content performance, audience engagement and AI usage cost.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="flex items-center gap-2">
            {selectedMonth ? (
              <span className="hidden text-sm text-muted-foreground sm:inline">{monthRangeLabel(selectedMonth, hydrated)}</span>
            ) : null}
            <Input
              type="month"
              value={selectedMonth}
              onChange={(event) => setMonth(event.target.value)}
              className="h-9 w-40"
              aria-label="Analytics month"
            />
          </div>
          <Button variant="outline" className="h-9 rounded-full px-4" disabled={!clientId} onClick={() => setRecordOpen(true)}>
            <Plus className="size-4" />
            Record metrics
          </Button>
        </div>
      </div>

      <ErrorNote error={query.error ?? action.error} />
      <SuccessNote message={action.message} />
      {clientId && query.isPending ? <LoadingNote label="Loading analytics…" /> : null}

      <div className="grid gap-3 sm:grid-cols-2 @3xl/main:grid-cols-5">
        {[
          { label: "Published Posts", value: stats?.publishedPosts ?? "—", hint: deltaHint(stats?.publishedChangePct ?? null, "%"), icon: FileText, tone: "bg-[#e8f1ff] text-[#2563eb]" },
          { label: "Total Engagement", value: stats ? compact(stats.engagement) : "—", hint: deltaHint(stats?.engagementChangePct ?? null, "%"), icon: Users, tone: "bg-[#e9f9ef] text-[#16a34a]" },
          { label: "Total Reach", value: stats ? compact(stats.reach) : "—", hint: deltaHint(stats?.reachChangePct ?? null, "%"), icon: BarChart3, tone: "bg-[#f3eefe] text-[#7c3aed]" },
          {
            label: "Engagement Rate",
            value: stats ? `${stats.engagementRate.toFixed(2)}%` : "—",
            hint:
              stats?.engagementRateDelta == null
                ? "This month"
                : `${stats.engagementRateDelta > 0 ? "↑" : stats.engagementRateDelta < 0 ? "↓" : "→"} ${Math.abs(stats.engagementRateDelta).toFixed(2)} pp`,
            icon: MousePointerClick,
            tone: "bg-[#e8f1ff] text-[#2563eb]",
          },
          { label: "AI Cost (This Month)", value: stats ? money(stats.aiCostUsd) : "—", hint: deltaHint(stats?.aiCostChangePct ?? null, "%", true), icon: DollarSign, tone: "bg-[#e9f9ef] text-[#16a34a]" },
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

      <div className="grid min-w-0 gap-4 @4xl/main:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_280px]">
        <section className="min-w-0 rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
          <div className="mb-2 flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold text-[#10284a] dark:text-white">Performance Trend</div>
              <div className="text-xs text-muted-foreground">Engagement (likes, comments, shares) over time.</div>
            </div>
            <div className="flex gap-3 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-[#1877f2]" /> Facebook</span>
              <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-[#7c3aed]" /> LinkedIn</span>
            </div>
          </div>
          <TrendChart points={query.data?.trend ?? []} />
        </section>

        <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
          <div className="mb-3 text-sm font-semibold text-[#10284a] dark:text-white">Platform Performance</div>
          <div className="space-y-3">
            {(query.data?.platforms ?? []).map((item) => (
              <div key={item.platform} className="rounded-xl border border-[#eef3f8] p-3">
                <div className="mb-2 flex items-center gap-2 text-sm font-medium">
                  <span className={cn("inline-flex size-7 items-center justify-center rounded-lg text-[10px] font-bold text-white", item.platform === "linkedin" ? "bg-[#0a66c2]" : "bg-[#1877f2]")}>
                    {item.platform === "linkedin" ? "in" : "f"}
                  </span>
                  {platformLabel(item.platform)}
                  <span className="text-xs font-normal text-muted-foreground">{item.posts} {item.posts === 1 ? "post" : "posts"}</span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div><div className="text-muted-foreground">Engagements</div><div className="font-semibold">{compact(item.engagement)}</div></div>
                  <div><div className="text-muted-foreground">Reach</div><div className="font-semibold">{compact(item.reach)}</div></div>
                  <div><div className="text-muted-foreground">Eng. Rate</div><div className="font-semibold">{item.engagementRate.toFixed(2)}%</div></div>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#10284a] dark:text-white">
            <Layers3 className="size-4 text-[#2563eb]" />
            Content Pillar Performance
          </div>
          <div className="flex items-center gap-3">
            <div className="relative size-24 shrink-0 rounded-full" style={{ background: donut }}>
              <div className="absolute inset-4 flex flex-col items-center justify-center rounded-full bg-white text-center dark:bg-card">
                <div className="text-lg font-semibold">{stats?.publishedPosts ?? 0}</div>
                <div className="text-[10px] text-muted-foreground">Posts</div>
              </div>
            </div>
            <ul className="min-w-0 flex-1 space-y-1.5">
              {pillars.map((item, index) => (
                <li key={item.key} className="flex items-center gap-2 text-[11px]">
                  <span className="size-2 rounded-full" style={{ background: PILLAR_COLORS[index % PILLAR_COLORS.length] }} />
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                  <span className="text-muted-foreground">{item.percent}% ({item.count})</span>
                </li>
              ))}
              {query.isSuccess && pillars.length === 0 ? <li className="text-xs text-muted-foreground">No published posts this month.</li> : null}
            </ul>
          </div>
        </section>
      </div>

      <div className="grid min-w-0 gap-4 @4xl/main:grid-cols-[minmax(0,1fr)_280px]">
        <section className="min-w-0 rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-[#10284a] dark:text-white">Published Content</div>
              <div className="text-xs text-muted-foreground">All approved content published manually (recorded).</div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-full bg-[#f4f7fb] p-0.5">
                {(
                  [
                    ["all", `All (${query.data?.posts.length ?? 0})`],
                    ["facebook", `Facebook (${query.data?.posts.filter((post) => postPlatforms(post).includes("facebook")).length ?? 0})`],
                    ["linkedin", `LinkedIn (${query.data?.posts.filter((post) => postPlatforms(post).includes("linkedin")).length ?? 0})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTab(key)}
                    className={cn("rounded-full px-3 py-1 text-xs font-medium", tab === key ? "bg-[#10284a] text-white" : "text-slate-600")}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <Button variant="outline" className="h-8 rounded-full px-3 text-xs" onClick={exportCsv} disabled={!posts.length}>
                <Download className="size-3.5" />
                Export
              </Button>
            </div>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Title</TableHead>
                <TableHead>Pillar</TableHead>
                <TableHead>Platform</TableHead>
                <TableHead>Published On</TableHead>
                <TableHead>Engagement</TableHead>
                <TableHead>Reach</TableHead>
                <TableHead>Eng. Rate</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {posts.map((post, index) => (
                <TableRow key={post.id}>
                  <TableCell className="max-w-[220px] whitespace-normal font-medium text-[#10284a]">{post.title}</TableCell>
                  <TableCell>
                    <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", PILLAR_TONES[index % PILLAR_TONES.length])}>{post.pillarName}</span>
                  </TableCell>
                  <TableCell>
                    <span className="inline-flex gap-1">
                      {postPlatforms(post).map((platform) => (
                        <span key={platform} title={platformLabel(platform)} className={cn("inline-flex size-7 items-center justify-center rounded-lg text-[10px] font-bold text-white", platform === "linkedin" ? "bg-[#0a66c2]" : "bg-[#1877f2]")}>
                          {platform === "linkedin" ? "in" : "f"}
                        </span>
                      ))}
                    </span>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {hydrated && post.publishedAt ? format(new Date(post.publishedAt), "d MMM yyyy") : "—"}
                  </TableCell>
                  <TableCell>{post.recorded ? compact(post.engagement) : "—"}</TableCell>
                  <TableCell>{post.recorded ? compact(post.reach) : "—"}</TableCell>
                  <TableCell>{post.recorded ? `${post.engagementRate.toFixed(2)}%` : "—"}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="icon" className="size-8" aria-label={`View ${post.title}`} onClick={() => setDetail(post)}>
                        <Eye className="size-4" />
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${post.title}`}>
                            <MoreHorizontal className="size-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => setDetail(post)}>View details</DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => {
                              setRecordDraftId(post.id);
                              setRecordOpen(true);
                            }}
                          >
                            Record metrics
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {query.isSuccess && posts.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">No published posts in this month.</div>
          ) : null}
        </section>

        <aside className="space-y-4">
          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm font-semibold text-[#10284a] dark:text-white">Top Performing Topics</div>
              <button type="button" className="text-xs font-medium text-[#1d4ed8] hover:underline" onClick={() => setTopicsOpen(true)}>
                View All →
              </button>
            </div>
            <ol className="space-y-3">
              {(query.data?.topTopics ?? []).slice(0, 3).map((topic, index) => (
                <li key={topic.title} className="flex gap-3">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[#e8f1ff] text-[11px] font-semibold text-[#1d4ed8]">{index + 1}</span>
                  <div>
                    <div className="text-sm font-medium text-[#10284a]">{topic.title}</div>
                    <div className="text-xs text-muted-foreground">{compact(topic.engagement)} engagements</div>
                  </div>
                </li>
              ))}
              {query.isSuccess && (query.data?.topTopics.length ?? 0) === 0 ? (
                <li className="text-sm text-muted-foreground">No topic performance recorded yet.</li>
              ) : null}
            </ol>
          </section>

          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm font-semibold text-[#10284a] dark:text-white">AI Usage & Cost</div>
              <Link href="/dashboard/reports" className="text-xs font-medium text-[#1d4ed8] hover:underline">
                View Details →
              </Link>
            </div>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Total Tokens</dt><dd className="font-medium">{compact(query.data?.usage.tokens ?? 0)}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Total Cost</dt><dd className="font-medium">{money(query.data?.usage.costUsd ?? 0)}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Avg. Cost per Post</dt><dd className="font-medium">{money(query.data?.usage.costPerPost ?? 0)}</dd></div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Top Model</dt>
                <dd className="font-medium">
                  {query.data?.usage.topModel ? `${query.data.usage.topModel} (${query.data.usage.topModelShare}%)` : "—"}
                </dd>
              </div>
            </dl>
          </section>
        </aside>
      </div>

      <Dialog
        open={recordOpen}
        onOpenChange={(open) => {
          setRecordOpen(open);
          if (open) setRecordDraftId(recordable[0]?.id ?? "");
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <form className="grid gap-4" onSubmit={onSubmit}>
            <DialogHeader>
              <DialogTitle>Record metrics</DialogTitle>
              <DialogDescription>Enter engagement after a post is live. Metrics stay manual until a network sync exists.</DialogDescription>
            </DialogHeader>
            {recordable.length === 0 ? (
              <p className="text-sm text-muted-foreground">Publish a draft first, then record its metrics here.</p>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                <div className="grid gap-2 md:col-span-2">
                  <Label htmlFor="draftId">Published draft</Label>
                  <NativeSelect
                    id="draftId"
                    name="draftId"
                    className="w-full"
                    required
                    value={selectedRecord ? recordKey(selectedRecord) : ""}
                    onChange={(event) => setRecordDraftId(event.target.value)}
                  >
                    {recordable.map((item) => (
                      <option key={recordKey(item)} value={recordKey(item)}>
                        {platformLabel(item.platform)} · {item.title}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="platform">Platform</Label>
                  <NativeSelect id="platform" name="platform" className="w-full" key={selectedRecord ? recordKey(selectedRecord) : ""} defaultValue={selectedRecord?.platform ?? "facebook"}>
                    <option value="facebook">Facebook</option>
                    <option value="linkedin">LinkedIn</option>
                  </NativeSelect>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="publishedAt">Published on</Label>
                  <Input
                    id="publishedAt"
                    name="publishedAt"
                    type="date"
                    required
                    key={`${selectedRecord?.id}-date`}
                    defaultValue={
                      hydrated && selectedRecord?.publishedAt
                        ? format(new Date(selectedRecord.publishedAt), "yyyy-MM-dd")
                        : ""
                    }
                  />
                </div>
                <Input name="reactions" type="number" placeholder="Reactions" />
                <Input name="comments" type="number" placeholder="Comments" />
                <Input name="shares" type="number" placeholder="Shares" />
                <Input name="impressions" type="number" placeholder="Impressions" />
                <Input name="reach" type="number" placeholder="Reach" />
              </div>
            )}
            <DialogFooter>
              <Button type="submit" disabled={action.pending !== null || recordable.length === 0}>
                {action.pending === "save" ? "Saving…" : "Save metrics"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={topicsOpen} onOpenChange={setTopicsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Top Performing Topics</DialogTitle>
            <DialogDescription>Topics ranked by recorded engagement this month.</DialogDescription>
          </DialogHeader>
          <ol className="space-y-3">
            {(query.data?.topTopics ?? []).map((topic, index) => (
              <li key={topic.title} className="flex justify-between gap-3 text-sm">
                <span>{index + 1}. {topic.title}</span>
                <span className="text-muted-foreground">{compact(topic.engagement)}</span>
              </li>
            ))}
            {(query.data?.topTopics.length ?? 0) === 0 ? <li className="text-sm text-muted-foreground">No topic performance recorded yet.</li> : null}
          </ol>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(detail)} onOpenChange={(open) => !open && setDetail(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{detail?.title ?? "Post"}</DialogTitle>
            <DialogDescription>{detail?.pillarName}</DialogDescription>
          </DialogHeader>
          {detail ? (
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between"><dt className="text-muted-foreground">Platform</dt><dd>{postPlatforms(detail).map(platformLabel).join(" & ")}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Engagement</dt><dd>{detail.recorded ? compact(detail.engagement) : "Not recorded"}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Reach</dt><dd>{detail.recorded ? compact(detail.reach) : "Not recorded"}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Engagement rate</dt><dd>{detail.recorded ? `${detail.engagementRate.toFixed(2)}%` : "Not recorded"}</dd></div>
            </dl>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
