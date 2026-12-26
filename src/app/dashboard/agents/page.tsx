"use client";

import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/api/client";
import { Card } from "@/components/ui/card";
import { useClient, withClientId } from "@/components/dashboard/client-context";

export default function AgentsPage() {
  const { clientId } = useClient();
  const query = useQuery({
    queryKey: ["agents", clientId],
    enabled: Boolean(clientId),
    queryFn: () =>
      apiGet<{
        items: Array<{
          agentName: string;
          task: string;
          status: string;
          model?: string;
          startedAt?: string;
          completedAt?: string;
          tokenUsage?: { totalTokens?: number };
          error?: string;
          retryCount?: number;
        }>;
      }>(withClientId("/api/agents", clientId)),
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Agent Monitor</h1>
      <Card className="overflow-x-auto">
        <table className="min-w-full text-left text-sm">
          <thead>
            <tr className="border-b text-[#5b6b7c]">
              <th className="py-2 pr-4">Agent</th>
              <th className="py-2 pr-4">Task</th>
              <th className="py-2 pr-4">Status</th>
              <th className="py-2 pr-4">Model</th>
              <th className="py-2 pr-4">Tokens</th>
              <th className="py-2 pr-4">Retries</th>
              <th className="py-2">Error</th>
            </tr>
          </thead>
          <tbody>
            {(query.data?.items ?? []).map((item, index) => (
              <tr key={`${item.agentName}-${index}`} className="border-b border-[#eef2f6] align-top">
                <td className="py-2 pr-4">{item.agentName}</td>
                <td className="py-2 pr-4">{item.task}</td>
                <td className="py-2 pr-4">{item.status}</td>
                <td className="py-2 pr-4">{item.model ?? "—"}</td>
                <td className="py-2 pr-4">{item.tokenUsage?.totalTokens ?? 0}</td>
                <td className="py-2 pr-4">{item.retryCount ?? 0}</td>
                <td className="py-2">{item.error ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
