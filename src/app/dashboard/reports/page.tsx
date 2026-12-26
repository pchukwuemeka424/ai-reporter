"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { ErrorNote, LoadingNote } from "@/components/ui/feedback";
import { useClient, withClientId } from "@/components/dashboard/client-context";

interface Report {
  clientName: string;
  month: string;
  posts: Array<{ id: string; platform: string; publishedAt: string; status: string; excerpt: string }>;
  metrics: { reactions: number; comments: number; shares: number; impressions: number };
  topTopics: Array<{ title: string; count: number }>;
  sources: Array<{ title: string; url: string; publisher: string }>;
  aiCostUsd: number;
  monthlyFee: number;
  marginUsd: number;
}

export default function ReportsPage() {
  const { clientId } = useClient();
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const query = useQuery({
    queryKey: ["report", clientId, month],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<Report>(withClientId(`/api/reports/monthly?month=${month}`, clientId)),
  });
  const report = query.data;

  return (
    <div className="space-y-6 print:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <h1 className="text-2xl font-semibold">Monthly report</h1>
        <div className="flex gap-2">
          <input
            type="month"
            value={month}
            onChange={(event) => setMonth(event.target.value)}
            className="rounded-md border border-[#d9e0e8] px-3 py-2 text-sm"
          />
          <Button variant="secondary" onClick={() => window.print()}>
            Print
          </Button>
        </div>
      </div>
      <ErrorNote error={query.error} />
      {query.isPending ? <LoadingNote /> : null}
      {report ? (
        <>
          <div>
            <h2 className="text-xl font-semibold">
              {report.clientName} · {report.month}
            </h2>
            <p className="text-sm text-[#5b6b7c]">Metrics are entered by hand after publication.</p>
          </div>
          <div className="grid gap-4 md:grid-cols-4">
            <Card>
              <CardTitle>Posts published</CardTitle>
              <p className="mt-2 text-2xl font-semibold">{report.posts.length}</p>
            </Card>
            <Card>
              <CardTitle>Impressions</CardTitle>
              <p className="mt-2 text-2xl font-semibold">{report.metrics.impressions}</p>
            </Card>
            <Card>
              <CardTitle>AI cost</CardTitle>
              <p className="mt-2 text-2xl font-semibold">${report.aiCostUsd.toFixed(2)}</p>
            </Card>
            <Card>
              <CardTitle>Margin</CardTitle>
              <p className="mt-2 text-2xl font-semibold">${report.marginUsd.toFixed(2)}</p>
              <p className="text-xs text-[#5b6b7c]">Fee ${report.monthlyFee.toFixed(2)}</p>
            </Card>
          </div>
          <Card>
            <CardTitle>Published posts</CardTitle>
            <ul className="mt-3 space-y-2 text-sm">
              {report.posts.map((post) => (
                <li key={post.id}>
                  {new Date(post.publishedAt).toLocaleDateString()} · {post.platform} · {post.excerpt}
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <CardTitle>Top topics</CardTitle>
            <ul className="mt-3 space-y-1 text-sm">
              {report.topTopics.map((topic) => (
                <li key={topic.title}>
                  {topic.title} · {topic.count}
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <CardTitle>Sources used</CardTitle>
            <ul className="mt-3 space-y-1 text-sm">
              {report.sources.map((source) => (
                <li key={source.url}>
                  {source.publisher}: {source.title}
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <CardTitle>Engagement</CardTitle>
            <p className="mt-2 text-sm">
              Reactions {report.metrics.reactions} · Comments {report.metrics.comments} · Shares {report.metrics.shares}
            </p>
          </Card>
        </>
      ) : null}
    </div>
  );
}
