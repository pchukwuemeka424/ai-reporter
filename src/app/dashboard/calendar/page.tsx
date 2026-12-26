"use client";

import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/api/client";
import { Card, CardTitle } from "@/components/ui/card";
import { useClient, withClientId } from "@/components/dashboard/client-context";

export default function CalendarPage() {
  const { clientId } = useClient();
  const query = useQuery({
    queryKey: ["calendar", clientId],
    enabled: Boolean(clientId),
    queryFn: () =>
      apiGet<{
        topics: Array<{ title: string; researchDate: string; kind: string; status: string }>;
        drafts: Array<{ platform: string; status: string; fullContent: string }>;
        distribution: Array<{ name: string; count: number }>;
      }>(withClientId("/api/calendar", clientId)),
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Editorial Calendar</h1>
      <Card>
        <CardTitle>Pillar distribution</CardTitle>
        <ul className="mt-3 grid gap-2 text-sm md:grid-cols-3">
          {(query.data?.distribution ?? []).map((item) => (
            <li key={item.name}>
              {item.name}: {item.count}
            </li>
          ))}
        </ul>
      </Card>
      <Card>
        <CardTitle>Daily topics</CardTitle>
        <ul className="mt-3 space-y-2 text-sm">
          {(query.data?.topics ?? []).map((topic) => (
            <li key={topic.title + topic.researchDate}>
              {new Date(topic.researchDate).toLocaleDateString()} — {topic.title} ({topic.kind}, {topic.status})
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
