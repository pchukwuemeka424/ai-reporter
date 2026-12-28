"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart3,
  Download,
  FileText,
  Percent,
  Printer,
  Sparkles,
  Users,
  Wallet,
} from "lucide-react";
import { apiGet } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorNote, LoadingNote } from "@/components/ui/feedback";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { useInitialAppName } from "@/components/dashboard/branding-context";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";

interface Report {
  clientName: string;
  month: string;
  monthLabel: string;
  previousMonthLabel: string;
  posts: Array<{ id: string; platform: string; publishedAt: string; status: string; excerpt: string; title: string }>;
  metrics: { reactions: number; comments: number; shares: number; impressions: number };
  topTopics: Array<{ title: string; count: number }>;
  sources: Array<{ title: string; url: string; publisher: string }>;
  aiCostUsd: number;
  monthlyFee: number;
  marginUsd: number;
  feeSet: boolean;
  stats: {
    postsPublished: number;
    postsChangePct: number | null;
    impressions: number;
    impressionsChangePct: number | null;
    engagement: number;
    engagementChangePct: number | null;
    aiCostUsd: number;
    aiCostChangePct: number | null;
    marginUsd: number | null;
    recordedPosts: number;
  };
  trend: Array<{ date: string; label: string; facebook: number; linkedin: number }>;
  pillarDistribution: Array<{ key: string; name: string; count: number; percent: number; engagement: number }>;
  topTopicsByEngagement: Array<{
    title: string;
    pillarName: string;
    engagement: number;
    reach: number;
    engagementRate: number;
    recorded: boolean;
  }>;
  sourceUsage: Array<{ publisher: string; itemsRetrieved: number }>;
  summary: string;
  takeaways: string[];
  nextMonthFocus: string[];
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
const RANK_TONES = ["bg-[#f5c451] text-[#7a4b00]", "bg-[#d6dee8] text-[#334155]", "bg-[#e8b48a] text-[#7c3f12]"];

function compact(value: number) {
  return value.toLocaleString("en-US");
}

function money(value: number) {
  return `$${value.toFixed(2)}`;
}

function deltaHint(value: number | null, previousMonthLabel: string, invert = false) {
  if (value == null) return "This month";
  const up = invert ? value < 0 : value > 0;
  const down = invert ? value > 0 : value < 0;
  return `${up ? "↑" : down ? "↓" : "→"} ${Math.abs(value)}% vs ${previousMonthLabel}`;
}

function niceMax(value: number) {
  if (value <= 0) return 4;
  const exp = 10 ** Math.floor(Math.log10(value));
  const n = value / exp;
  const nice = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return nice * exp;
}

function TrendChart({ points }: { points: Report["trend"] }) {
  const width = 560;
  const height = 190;
  const pad = 28;
  const max = niceMax(Math.max(0, ...points.flatMap((point) => [point.facebook, point.linkedin])));
  function coords(key: "facebook" | "linkedin") {
    return points.map((point, index) => {
      const x = pad + (index * (width - pad * 2)) / Math.max(points.length - 1, 1);
      const y = height - pad - (point[key] / max) * (height - pad * 2);
      return { x, y };
    });
  }
  function pathFor(key: "facebook" | "linkedin") {
    return coords(key)
      .map((point, index) => `${index === 0 ? "M" : "L"}${point.x},${point.y}`)
      .join(" ");
  }
  function areaFor(key: "facebook" | "linkedin") {
    const line = coords(key);
    if (!line.length) return "";
    return `${pathFor(key)} L${line[line.length - 1].x},${height - pad} L${line[0].x},${height - pad} Z`;
  }
  const labels = points.filter((_, index) => index === 0 || index === points.length - 1 || (index + 1) % 3 === 0);
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-48 w-full">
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
      <path d={areaFor("facebook")} fill="#1877f222" />
      <path d={areaFor("linkedin")} fill="#7c3aed22" />
      <path d={pathFor("facebook")} fill="none" stroke="#1877f2" strokeWidth="2.5" />
      <path d={pathFor("linkedin")} fill="none" stroke="#7c3aed" strokeWidth="2.5" />
      {labels.map((point) => {
        const index = points.findIndex((item) => item.date === point.date);
        const x = pad + (index * (width - pad * 2)) / Math.max(points.length - 1, 1);
        return (
          <text key={point.date} x={x} y={height - 6} textAnchor="middle" className="fill-slate-400 text-[9px]">
            {point.label}
          </text>
        );
      })}
    </svg>
  );
}

function download(filename: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export default function ReportsPage() {
  const { clientId } = useClient();
  const appName = useInitialAppName();
  const hydrated = useHydrated();
  const settingsQuery = useQuery({
    queryKey: ["settings"],
    queryFn: () => apiGet<{ settings: { appName?: string } }>("/api/settings"),
  });
  const reportName = settingsQuery.data?.settings.appName?.trim() || appName;
  const [month, setMonth] = useState("");
  const [topicsOpen, setTopicsOpen] = useState(false);
  const query = useQuery({
    queryKey: ["report", clientId, month],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<Report>(withClientId(month ? `/api/reports/monthly?month=${month}` : "/api/reports/monthly", clientId)),
  });
  const report = query.data;
  const selectedMonth = month || report?.month || "";
  const previousLabel = report?.previousMonthLabel ?? "last month";
  const pillars = useMemo(() => report?.pillarDistribution ?? [], [report?.pillarDistribution]);
  const donut = useMemo(() => {
    if (!report?.stats.postsPublished) return "conic-gradient(#e2e8f0 0 100%)";
    let cursor = 0;
    const stops = pillars.map((item, index) => {
      const start = cursor;
      cursor += item.percent;
      return `${PILLAR_COLORS[index % PILLAR_COLORS.length]} ${start}% ${cursor}%`;
    });
    return `conic-gradient(${stops.join(", ")})`;
  }, [pillars, report?.stats.postsPublished]);

  function exportCsv() {
    if (!report) return;
    const rows = [
      ["Section", "Name", "Value"],
      ["Summary", "Posts published", String(report.stats.postsPublished)],
      ["Summary", "Impressions", String(report.stats.impressions)],
      ["Summary", "Engagement", String(report.stats.engagement)],
      ["Summary", "AI cost", report.stats.aiCostUsd.toFixed(2)],
      ["Summary", "Margin", report.stats.marginUsd == null ? "" : report.stats.marginUsd.toFixed(2)],
      ...report.topTopicsByEngagement.map((topic) => ["Topic", topic.title, String(topic.engagement)]),
      ...report.sourceUsage.map((source) => ["Source", source.publisher, String(source.itemsRetrieved)]),
    ];
    download(
      `monthly-report-${report.month}.csv`,
      rows.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(",")).join("\n"),
      "text/csv;charset=utf-8",
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-4 print:gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#10284a] dark:text-white">Monthly Report</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {`A comprehensive performance summary for ${reportName}${hydrated && report?.monthLabel ? ` – ${report.monthLabel}` : ""}.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Input
            type="month"
            value={selectedMonth}
            onChange={(event) => setMonth(event.target.value)}
            className="h-9 w-40"
            aria-label="Report month"
          />
          <Button variant="outline" className="h-9 rounded-full px-3" disabled={!report} onClick={() => window.print()}>
            <Download className="size-4" />
            Export PDF
          </Button>
          <Button variant="outline" className="h-9 rounded-full px-3" disabled={!report} onClick={exportCsv}>
            <Download className="size-4" />
            Export CSV
          </Button>
          <Button variant="outline" className="h-9 rounded-full px-3" onClick={() => window.print()}>
            <Printer className="size-4" />
            Print
          </Button>
          <Button className="h-9 rounded-full bg-[#10284a] px-4 text-white hover:bg-[#0c1f3b]" disabled={!clientId} onClick={() => void query.refetch()}>
            Generate Report
          </Button>
        </div>
      </div>

      <ErrorNote error={query.error} />
      {clientId && query.isPending ? <LoadingNote label="Loading monthly report…" /> : null}

      <div className="grid gap-3 sm:grid-cols-2 @3xl/main:grid-cols-5">
        {[
          {
            label: "Posts Published",
            value: report ? compact(report.stats.postsPublished) : "—",
            hint: deltaHint(report?.stats.postsChangePct ?? null, previousLabel),
            icon: FileText,
            tone: "bg-[#e8f1ff] text-[#2563eb]",
          },
          {
            label: "Impressions (Reach)",
            value: report ? compact(report.stats.impressions) : "—",
            hint: deltaHint(report?.stats.impressionsChangePct ?? null, previousLabel),
            icon: BarChart3,
            tone: "bg-[#e8f1ff] text-[#2563eb]",
          },
          {
            label: "Total Engagement",
            value: report ? compact(report.stats.engagement) : "—",
            hint: deltaHint(report?.stats.engagementChangePct ?? null, previousLabel),
            icon: Users,
            tone: "bg-[#e9f9ef] text-[#16a34a]",
          },
          {
            label: "AI Cost",
            value: report ? money(report.stats.aiCostUsd) : "—",
            hint: deltaHint(report?.stats.aiCostChangePct ?? null, previousLabel, true),
            icon: Wallet,
            tone: "bg-[#f3eefe] text-[#7c3aed]",
          },
          {
            label: "Margin",
            value: report?.stats.marginUsd == null ? "—" : money(report.stats.marginUsd),
            hint: report?.feeSet ? `Fee ${money(report.monthlyFee)}` : "Monthly fee not set",
            icon: Percent,
            tone: "bg-[#eef2ff] text-[#4338ca]",
          },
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

      <div className="grid min-w-0 gap-4 @4xl/main:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_280px]">
        <section className="min-w-0 rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-[#10284a] dark:text-white">Engagement Over Time</div>
              <div className="text-xs text-muted-foreground">Daily reactions, comments and shares across platforms.</div>
            </div>
            <div className="flex gap-3 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-[#1877f2]" /> Facebook</span>
              <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-[#7c3aed]" /> LinkedIn</span>
            </div>
          </div>
          <TrendChart points={report?.trend ?? []} />
        </section>

        <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
          <div className="mb-3 text-sm font-semibold text-[#10284a] dark:text-white">Content Distribution by Pillar</div>
          <div className="flex items-center gap-3">
            <div className="relative size-28 shrink-0 rounded-full" style={{ background: donut }}>
              <div className="absolute inset-5 flex flex-col items-center justify-center rounded-full bg-white text-center dark:bg-card">
                <div className="text-xl font-semibold">{report?.stats.postsPublished ?? 0}</div>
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

        <aside className="space-y-4">
          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-[#10284a] dark:text-white">
              <FileText className="size-4 text-[#2563eb]" />
              Report Summary
            </div>
            <p className="text-sm leading-6 text-slate-600">{report?.summary ?? "Loading the monthly summary…"}</p>
          </section>
          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-2 text-sm font-semibold text-[#10284a] dark:text-white">Key Takeaways</div>
            <ul className="space-y-2">
              {(report?.takeaways ?? []).map((item) => (
                <li key={item} className="flex gap-2 text-sm text-slate-600">
                  <span className="mt-1 size-2 shrink-0 rounded-full bg-emerald-500" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>

      <div className="grid min-w-0 gap-4 @4xl/main:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_280px]">
        <section className="min-w-0 rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
          <div className="mb-3 flex items-center justify-between">
            <div className="text-sm font-semibold text-[#10284a] dark:text-white">Top Topics (by Engagement)</div>
            <button type="button" className="text-xs font-medium text-[#1d4ed8] hover:underline print:hidden" onClick={() => setTopicsOpen(true)}>
              View All →
            </button>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>#</TableHead>
                <TableHead>Topic</TableHead>
                <TableHead>Pillar</TableHead>
                <TableHead>Engagement</TableHead>
                <TableHead>Reach</TableHead>
                <TableHead>Eng. Rate</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(report?.topTopicsByEngagement ?? []).slice(0, 5).map((topic, index) => (
                <TableRow key={topic.title}>
                  <TableCell>
                    <span className={cn("inline-flex size-6 items-center justify-center rounded-full text-[11px] font-semibold", RANK_TONES[index] ?? "bg-[#eef2f7] text-slate-600")}>
                      {index + 1}
                    </span>
                  </TableCell>
                  <TableCell className="max-w-[220px] whitespace-normal font-medium text-[#10284a]">{topic.title}</TableCell>
                  <TableCell>
                    <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", PILLAR_TONES[index % PILLAR_TONES.length])}>{topic.pillarName}</span>
                  </TableCell>
                  <TableCell>{topic.recorded ? compact(topic.engagement) : "—"}</TableCell>
                  <TableCell>{topic.recorded ? compact(topic.reach) : "—"}</TableCell>
                  <TableCell>{topic.recorded ? `${topic.engagementRate.toFixed(2)}%` : "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {query.isSuccess && (report?.topTopicsByEngagement.length ?? 0) === 0 ? (
            <div className="py-8 text-center text-sm text-muted-foreground">No published topics this month.</div>
          ) : null}
        </section>

        <section className="min-w-0 rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
          <div className="mb-3 text-sm font-semibold text-[#10284a] dark:text-white">Sources Used (Research & Intelligence)</div>
          <ul className="space-y-3">
            {(report?.sourceUsage ?? []).slice(0, 6).map((source) => (
              <li key={source.publisher} className="flex items-center gap-3">
                <span className="flex size-8 items-center justify-center rounded-lg bg-[#eef4ff] text-[10px] font-bold text-[#1d4ed8]">
                  {source.publisher.slice(0, 2).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-[#10284a]">{source.publisher}</span>
                <span className="text-xs text-muted-foreground">{source.itemsRetrieved}</span>
              </li>
            ))}
            {query.isSuccess && (report?.sourceUsage.length ?? 0) === 0 ? (
              <li className="text-sm text-muted-foreground">No sources recorded for published posts this month.</li>
            ) : null}
          </ul>
        </section>

        <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#10284a] dark:text-white">
            <Sparkles className="size-4 text-[#2563eb]" />
            Next Month Focus
          </div>
          <ul className="space-y-2">
            {(report?.nextMonthFocus ?? []).map((item) => (
              <li key={item} className="flex gap-2 text-sm text-slate-600">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#2563eb]" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <Link href="/dashboard/calendar" className="mt-3 inline-block text-xs font-medium text-[#1d4ed8] hover:underline print:hidden">
            Open calendar →
          </Link>
        </section>
      </div>

      <Dialog open={topicsOpen} onOpenChange={setTopicsOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Top Topics</DialogTitle>
            <DialogDescription>Published topics ranked by recorded engagement this month.</DialogDescription>
          </DialogHeader>
          <ol className="space-y-3">
            {(report?.topTopicsByEngagement ?? []).map((topic, index) => (
              <li key={topic.title} className="flex justify-between gap-3 text-sm">
                <span>
                  {index + 1}. {topic.title}
                </span>
                <span className="text-muted-foreground">{topic.recorded ? compact(topic.engagement) : "—"}</span>
              </li>
            ))}
            {(report?.topTopicsByEngagement.length ?? 0) === 0 ? <li className="text-sm text-muted-foreground">No published topics this month.</li> : null}
          </ol>
        </DialogContent>
      </Dialog>
    </div>
  );
}
