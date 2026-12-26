"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet, apiSend } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { ErrorNote, LoadingNote, SuccessNote, useAction } from "@/components/ui/feedback";
import { useClient, withClientId } from "@/components/dashboard/client-context";

interface Draft {
  _id: string;
  platform: "facebook" | "linkedin";
  fullContent: string;
  hashtags: string[];
  status: string;
  editorialNotes?: string;
  qualityScores?: { total?: number };
  sourceReferences?: Array<{ title: string; url: string; publisher: string }>;
  topicId?: { _id: string; title?: string };
}

const FAILED = ["fact_check_failed", "safety_failed", "quality_failed"];

export default function StudioPage() {
  const { clientId } = useClient();
  const query = useQuery({
    queryKey: ["drafts", clientId],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<{ items: Draft[] }>(withClientId("/api/content?limit=50", clientId)),
  });
  const publications = useQuery({
    queryKey: ["publications", clientId],
    enabled: Boolean(clientId),
    queryFn: () =>
      apiGet<{
        items: Array<{
          _id: string;
          draftId: string;
          status: string;
          scheduledFor: string;
          error?: string;
          externalUrl?: string;
        }>;
      }>(withClientId("/api/publications", clientId)),
  });
  const [selectedId, setSelectedId] = useState<string>("");
  const drafts = useMemo(() => query.data?.items ?? [], [query.data?.items]);
  const selected = useMemo(
    () => drafts.find((draft) => draft._id === selectedId) ?? drafts[0],
    [drafts, selectedId],
  );
  const counterpart = drafts.find(
    (draft) =>
      draft.topicId?._id !== undefined &&
      draft.topicId._id === selected?.topicId?._id &&
      draft.platform !== selected?.platform,
  );
  const action = useAction();
  const failed = selected ? FAILED.includes(selected.status) : false;
  const pendingApproval = selected?.status === "pending_approval";
  const publication = (publications.data?.items ?? []).find((item) => String(item.draftId) === selected?._id);

  function decide(name: string, body: Record<string, unknown>, done: string) {
    if (!selected) return;
    void action.run(name, async () => {
      await apiSend(withClientId(`/api/content/${selected._id}/decision`, clientId), "POST", body);
      await query.refetch();
      await publications.refetch();
      return done;
    });
  }

  function copy(value: string) {
    void action.run("copy", async () => {
      await navigator.clipboard.writeText(value);
      return "Copied.";
    });
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Content Studio</h1>
      <ErrorNote error={query.error ?? publications.error ?? action.error} />
      <SuccessNote message={action.message} />
      {query.isPending ? <LoadingNote label="Loading drafts…" /> : null}
      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <Card>
          <CardTitle>Drafts</CardTitle>
          <div className="mt-3 space-y-2">
            {drafts.map((draft) => (
              <button
                key={draft._id}
                className="block w-full rounded border border-[#d9e0e8] px-3 py-2 text-left text-sm"
                onClick={() => setSelectedId(draft._id)}
              >
                <div className="font-medium">{draft.platform}</div>
                <div className="text-[#5b6b7c]">{draft.status}</div>
              </button>
            ))}
            {query.isSuccess && drafts.length === 0 ? <p className="text-sm text-[#5b6b7c]">No drafts yet.</p> : null}
          </div>
        </Card>
        {selected ? (
          <div className="space-y-4">
            <Card>
              <CardTitle>
                {selected.platform} · {selected.status}
              </CardTitle>
              <p className="mt-2 text-sm text-[#5b6b7c]">
                Score {selected.qualityScores?.total ?? "n/a"} · {selected.topicId?.title}
              </p>
              {publication ? (
                <p className="mt-3 text-sm text-[#5b6b7c]">
                  Publication: {publication.status.replaceAll("_", " ")}
                  {publication.scheduledFor ? ` · ${new Date(publication.scheduledFor).toLocaleString()}` : ""}
                  {publication.error ? ` · ${publication.error}` : ""}
                  {publication.externalUrl ? (
                    <>
                      {" "}
                      ·{" "}
                      <a className="underline" href={publication.externalUrl} target="_blank" rel="noreferrer">
                        Open post
                      </a>
                    </>
                  ) : null}
                </p>
              ) : selected.status === "approved" ? (
                <p className="mt-3 text-sm text-[#5b6b7c]">
                  Approved. It will be scheduled when this client has a connected page and a posting slot. Until then,
                  copy the text and mark it published.
                </p>
              ) : null}
              {failed ? (
                <p className="mt-3 rounded-md border border-[#ead9a8] bg-[#fdf9ec] px-3 py-2 text-sm text-[#6b5310]">
                  This draft did not pass its checks, so it cannot be approved yet. {selected.editorialNotes}
                </p>
              ) : null}
              <pre className="mt-4 whitespace-pre-wrap font-sans text-sm leading-6">{selected.fullContent}</pre>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => copy(selected.fullContent)}>
                  Copy full post
                </Button>
                <Button variant="secondary" onClick={() => copy((selected.hashtags ?? []).join(" "))}>
                  Copy hashtags
                </Button>
                <Button
                  variant="secondary"
                  onClick={() =>
                    copy((selected.sourceReferences ?? []).map((item) => `${item.title}: ${item.url}`).join("\n"))
                  }
                >
                  Copy sources
                </Button>
                {pendingApproval ? (
                  <Button
                    disabled={action.pending !== null}
                    onClick={() => decide("approve", { decision: "approve" }, "Approved.")}
                  >
                    {action.pending === "approve" ? "Approving…" : "Approve"}
                  </Button>
                ) : null}
                {pendingApproval || failed ? (
                  <>
                    <Button
                      variant="danger"
                      disabled={action.pending !== null}
                      onClick={() => decide("reject", { decision: "reject" }, "Rejected.")}
                    >
                      Reject
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={action.pending !== null}
                      onClick={() => {
                        const notes = window.prompt("What should change?");
                        if (notes) decide("edit", { decision: "edit", notes }, "New version created.");
                      }}
                    >
                      {action.pending === "edit" ? "Rewriting…" : "Edit"}
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={action.pending !== null}
                      onClick={() => decide("regenerate", { decision: "regenerate" }, "New version created.")}
                    >
                      {action.pending === "regenerate" ? "Regenerating…" : "Regenerate"}
                    </Button>
                  </>
                ) : null}
                {selected.status === "approved" && publication?.status !== "publishing" ? (
                  <Button
                    disabled={action.pending !== null}
                    onClick={() =>
                      decide(
                        "publish",
                        { decision: "publish", platform: selected.platform, publishedAt: new Date().toISOString() },
                        "Marked as published.",
                      )
                    }
                  >
                    Mark manually published
                  </Button>
                ) : null}
                {publication && (publication.status === "needs_attention" || publication.status === "failed") ? (
                  <>
                    <Button
                      variant="secondary"
                      disabled={action.pending !== null}
                      onClick={() =>
                        void action.run("posted", async () => {
                          await apiSend(withClientId("/api/publications", clientId), "POST", {
                            publicationId: publication._id,
                            outcome: "posted",
                          });
                          await query.refetch();
                          await publications.refetch();
                          return "Marked as posted.";
                        })
                      }
                    >
                      It was posted
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={action.pending !== null}
                      onClick={() =>
                        void action.run("not-posted", async () => {
                          await apiSend(withClientId("/api/publications", clientId), "POST", {
                            publicationId: publication._id,
                            outcome: "not_posted",
                          });
                          await query.refetch();
                          await publications.refetch();
                          return "Marked as not posted.";
                        })
                      }
                    >
                      It was not posted
                    </Button>
                  </>
                ) : null}
              </div>
            </Card>
            {counterpart ? (
              <Card>
                <CardTitle>Side-by-side comparison · {counterpart.platform}</CardTitle>
                <pre className="mt-3 whitespace-pre-wrap font-sans text-sm leading-6">{counterpart.fullContent}</pre>
              </Card>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
