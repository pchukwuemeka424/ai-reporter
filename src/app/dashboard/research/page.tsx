"use client";

import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/api/client";
import { Card, CardTitle } from "@/components/ui/card";
import { useClient, withClientId } from "@/components/dashboard/client-context";

export default function ResearchPage() {
  const { clientId } = useClient();
  const query = useQuery({
    queryKey: ["research", clientId],
    enabled: Boolean(clientId),
    queryFn: () =>
      apiGet<{
        sources: Array<{ title: string; publisher: string; url: string; verificationStatus: string; reliability: string }>;
        registry: Array<{ name: string; enabled: boolean; lastError?: string; lastFetchedAt?: string }>;
        topics: Array<{ title: string; pillarKey: string; scores?: { total?: number }; cveIds?: string[] }>;
      }>(withClientId("/api/research", clientId)),
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Research Intelligence</h1>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle>Latest developments</CardTitle>
          <ul className="mt-3 space-y-3 text-sm">
            {(query.data?.sources ?? []).map((source) => (
              <li key={source.url + source.title}>
                <a className="font-medium underline" href={source.url} target="_blank" rel="noreferrer">
                  {source.title}
                </a>
                <div className="text-[#5b6b7c]">
                  {source.publisher} · {source.reliability} · {source.verificationStatus}
                </div>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardTitle>Topic discovery scores</CardTitle>
          <ul className="mt-3 space-y-3 text-sm">
            {(query.data?.topics ?? []).map((topic) => (
              <li key={topic.title}>
                <div className="font-medium">{topic.title}</div>
                <div className="text-[#5b6b7c]">
                  {topic.pillarKey} · score {topic.scores?.total ?? "n/a"}
                  {topic.cveIds?.length ? ` · ${topic.cveIds.join(", ")}` : ""}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <Card>
        <CardTitle>Source registry</CardTitle>
        <ul className="mt-3 grid gap-2 text-sm md:grid-cols-2">
          {(query.data?.registry ?? []).map((source) => (
            <li key={source.name}>
              {source.name} — {source.enabled ? "enabled" : "disabled"}
              {source.lastError ? <div className="text-[#8a1c1c]">{source.lastError}</div> : null}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
