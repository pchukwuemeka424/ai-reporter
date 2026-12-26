"use client";

import { FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet, apiSend } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardTitle } from "@/components/ui/card";
import { ErrorNote, useAction } from "@/components/ui/feedback";
import { useClient, withClientId } from "@/components/dashboard/client-context";

export default function AnalyticsPage() {
  const { clientId } = useClient();
  const action = useAction();
  const query = useQuery({
    queryKey: ["analytics", clientId],
    enabled: Boolean(clientId),
    queryFn: () =>
      apiGet<{
        items: Array<{
          platform: string;
          reactions: number;
          comments: number;
          shares: number;
          impressions: number;
          engagementRate: number;
        }>;
      }>(withClientId("/api/analytics", clientId)),
  });
  const month = new Date().toISOString().slice(0, 7);
  const cost = useQuery({
    queryKey: ["report-cost", clientId, month],
    enabled: Boolean(clientId),
    queryFn: () =>
      apiGet<{ aiCostUsd: number; monthlyFee: number; marginUsd: number }>(
        withClientId(`/api/reports/monthly?month=${month}`, clientId),
      ),
  });
  const drafts = useQuery({
    queryKey: ["published-drafts", clientId],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<{ items: Array<{ _id: string; platform: string; status: string }> }>(withClientId("/api/content?limit=50", clientId)),
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void action.run("save", async () => {
    await apiSend(withClientId("/api/analytics", clientId), "POST", {
      draftId: String(form.get("draftId")),
      platform: String(form.get("platform")),
      publishedAt: String(form.get("publishedAt")),
      reactions: Number(form.get("reactions") || 0),
      comments: Number(form.get("comments") || 0),
      shares: Number(form.get("shares") || 0),
      impressions: Number(form.get("impressions") || 0),
      reach: Number(form.get("reach") || 0),
    });
    await query.refetch();
    return "Metrics saved.";
    });
  }

  const facebook = (query.data?.items ?? []).filter((item) => item.platform === "facebook");
  const linkedin = (query.data?.items ?? []).filter((item) => item.platform === "linkedin");

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Analytics</h1>
      <ErrorNote error={query.error ?? action.error ?? cost.error} />
      {cost.data ? (
        <Card>
          <CardTitle>This month</CardTitle>
          <p className="mt-2 text-sm">
            AI cost ${cost.data.aiCostUsd.toFixed(2)} · Fee ${cost.data.monthlyFee.toFixed(2)} · Margin $
            {cost.data.marginUsd.toFixed(2)}
          </p>
        </Card>
      ) : null}
      <Card>
        <CardTitle>Record manually published metrics</CardTitle>
        <form className="mt-3 grid gap-3 md:grid-cols-3" onSubmit={onSubmit}>
          <select name="draftId" className="rounded-md border px-3 py-2 text-sm" required>
            {(drafts.data?.items ?? [])
              .filter((item) => item.status === "manually_published" || item.status === "published" || item.status === "approved")
              .map((item) => (
                <option key={item._id} value={item._id}>
                  {item.platform} {item._id.slice(-6)}
                </option>
              ))}
          </select>
          <select name="platform" className="rounded-md border px-3 py-2 text-sm">
            <option value="facebook">Facebook</option>
            <option value="linkedin">LinkedIn</option>
          </select>
          <Input name="publishedAt" type="date" required />
          <Input name="reactions" type="number" placeholder="Reactions" />
          <Input name="comments" type="number" placeholder="Comments" />
          <Input name="shares" type="number" placeholder="Shares" />
          <Input name="impressions" type="number" placeholder="Impressions" />
          <Input name="reach" type="number" placeholder="Reach" />
          <Button type="submit">Save metrics</Button>
        </form>
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardTitle>Facebook</CardTitle>
          <p className="mt-2 text-sm">{facebook.length} recorded posts</p>
        </Card>
        <Card>
          <CardTitle>LinkedIn</CardTitle>
          <p className="mt-2 text-sm">{linkedin.length} recorded posts</p>
        </Card>
      </div>
    </div>
  );
}
