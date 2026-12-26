"use client";

import { useQuery } from "@tanstack/react-query";
import { apiGet, apiSend } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { ErrorNote, SuccessNote, useAction } from "@/components/ui/feedback";
import { useClient, withClientId } from "@/components/dashboard/client-context";

interface Overview {
  latestWorkflow?: { status?: string; currentStage?: string; error?: string; executionId?: string };
  topicsToday: number;
  researchCompleted: number;
  postsGenerated: number;
  pendingApprovals: number;
  approvedContent: number;
  failedWorkflows: number;
  latestIntel: Array<{ title: string; publisher: string; url: string }>;
  recentAgents: Array<{ agentName: string; status: string; task: string }>;
}

export default function OverviewPage() {
  const { clientId } = useClient();
  const query = useQuery({
    queryKey: ["overview", clientId],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<Overview>(withClientId("/api/dashboard/overview", clientId)),
  });

  const data = query.data;
  const action = useAction();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Overview</h1>
          <p className="text-sm text-[#5b6b7c]">Today’s generation status and recent intelligence.</p>
        </div>
        <Button
          disabled={action.pending !== null}
          onClick={() =>
            action.run("run", async () => {
              await apiSend(withClientId("/api/jobs", clientId), "POST");
              await query.refetch();
              return "Run queued. Drafts appear in Content Studio when it finishes.";
            })
          }
        >
          Run workflow now
        </Button>
      </div>
      <ErrorNote error={query.error ?? action.error} />
      <SuccessNote message={action.message} />
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardTitle>Workflow</CardTitle>
          <p className="mt-2 text-lg font-semibold">{data?.latestWorkflow?.status ?? "No runs yet"}</p>
          <p className="text-sm text-[#5b6b7c]">{data?.latestWorkflow?.currentStage ?? "Waiting for the daily job"}</p>
        </Card>
        <Card>
          <CardTitle>Topics discovered</CardTitle>
          <p className="mt-2 text-3xl font-semibold">{data?.topicsToday ?? 0}</p>
        </Card>
        <Card>
          <CardTitle>Research completed</CardTitle>
          <p className="mt-2 text-3xl font-semibold">{data?.researchCompleted ?? 0}</p>
        </Card>
        <Card>
          <CardTitle>Posts generated</CardTitle>
          <p className="mt-2 text-3xl font-semibold">{data?.postsGenerated ?? 0}</p>
        </Card>
        <Card>
          <CardTitle>Pending approvals</CardTitle>
          <p className="mt-2 text-3xl font-semibold">{data?.pendingApprovals ?? 0}</p>
        </Card>
        <Card>
          <CardTitle>Approved content</CardTitle>
          <p className="mt-2 text-3xl font-semibold">{data?.approvedContent ?? 0}</p>
        </Card>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle>Latest intelligence</CardTitle>
          <ul className="mt-3 space-y-2 text-sm">
            {(data?.latestIntel ?? []).map((item) => (
              <li key={item.url}>
                <a className="font-medium underline" href={item.url} target="_blank" rel="noreferrer">
                  {item.title}
                </a>
                <div className="text-[#5b6b7c]">{item.publisher}</div>
              </li>
            ))}
            {data && data.latestIntel.length === 0 ? <li>No intelligence retrieved yet.</li> : null}
          </ul>
        </Card>
        <Card>
          <CardTitle>Recent agent activity</CardTitle>
          <ul className="mt-3 space-y-2 text-sm">
            {(data?.recentAgents ?? []).map((item, index) => (
              <li key={`${item.agentName}-${index}`}>
                <span className="font-medium">{item.agentName}</span> — {item.status}
                <div className="text-[#5b6b7c]">{item.task}</div>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
