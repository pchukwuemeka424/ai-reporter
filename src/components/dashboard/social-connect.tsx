"use client";

import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { apiGet, apiSend } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorNote, SuccessNote, useAction } from "@/components/ui/feedback";

interface SocialPayload {
  accounts: Array<{ platform: string; pageName: string; pageId: string; expiresAt?: string }>;
  pending: { platform: string; pages: Array<{ pageId: string; pageName: string }> } | null;
}

export function SocialConnect({ clientId }: { clientId: string }) {
  const pendingId = useSearchParams().get("pending");
  const query = useQuery({
    queryKey: ["social", clientId, pendingId],
    queryFn: () =>
      apiGet<SocialPayload>(
        `/api/social/accounts?clientId=${clientId}${pendingId ? `&pending=${pendingId}` : ""}`,
      ),
  });
  const action = useAction();

  function connect(platform: "linkedin" | "facebook") {
    void action.run(platform, async () => {
      const result = await apiGet<{ url: string }>(`/api/social/${platform}/start?clientId=${clientId}`);
      window.location.assign(result.url);
      return "Opening the network login.";
    });
  }

  function choose(pageId: string) {
    if (!pendingId) return;
    void action.run("page", async () => {
      await apiSend(`/api/social/accounts?clientId=${clientId}`, "POST", { pendingId, pageId });
      await query.refetch();
      return "Page connected. Approved drafts with a posting slot will be scheduled.";
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Social accounts</CardTitle>
        <CardDescription>
          Connect a company page to schedule approved posts. Until a page is connected, copy the approved text and mark it
          published.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ErrorNote error={query.error ?? action.error} />
        <SuccessNote message={action.message} />
        <ul className="mt-3 space-y-1 text-sm">
          {(query.data?.accounts ?? []).map((account) => (
            <li key={account.platform}>
              {account.platform}: {account.pageName}
              {account.expiresAt ? ` · token expires ${new Date(account.expiresAt).toLocaleDateString()}` : ""}
            </li>
          ))}
          {query.isSuccess && (query.data?.accounts.length ?? 0) === 0 ? (
            <li className="text-muted-foreground">No pages connected.</li>
          ) : null}
        </ul>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="outline" disabled={action.pending !== null} onClick={() => connect("linkedin")}>
            Connect LinkedIn
          </Button>
          <Button variant="outline" disabled={action.pending !== null} onClick={() => connect("facebook")}>
            Connect Facebook
          </Button>
        </div>
        {query.data?.pending ? (
          <div className="mt-4 space-y-2">
            <p className="text-sm font-medium">Choose the {query.data.pending.platform} page</p>
            {query.data.pending.pages.map((page) => (
              <Button key={page.pageId} variant="outline" disabled={action.pending !== null} onClick={() => choose(page.pageId)}>
                {page.pageName}
              </Button>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
