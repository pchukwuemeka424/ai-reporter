"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet, apiSend } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";

interface Draft {
  _id: string;
  platform: "facebook" | "linkedin";
  fullContent: string;
  hashtags: string[];
  status: string;
  editorialNotes?: string;
  qualityScores?: { total?: number };
  sourceReferences?: Array<{ title: string; url: string; publisher: string }>;
  topicId?: { title?: string };
}

export default function StudioPage() {
  const query = useQuery({
    queryKey: ["drafts"],
    queryFn: () => apiGet<{ items: Draft[] }>("/api/content?limit=50"),
  });
  const [selectedId, setSelectedId] = useState<string>("");
  const drafts = useMemo(() => query.data?.items ?? [], [query.data?.items]);
  const selected = useMemo(
    () => drafts.find((draft) => draft._id === selectedId) ?? drafts[0],
    [drafts, selectedId],
  );
  const counterpart = drafts.find(
    (draft) => draft.topicId && selected?.topicId && draft.platform !== selected.platform && draft._id !== selected._id,
  );

  async function copy(value: string) {
    await navigator.clipboard.writeText(value);
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Content Studio</h1>
      {query.error ? <p className="text-sm text-[#8a1c1c]">{(query.error as Error).message}</p> : null}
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
            {drafts.length === 0 ? <p className="text-sm text-[#5b6b7c]">No drafts yet.</p> : null}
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
              <pre className="mt-4 whitespace-pre-wrap text-sm leading-6">{selected.fullContent}</pre>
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
                <Button
                  onClick={async () => {
                    await apiSend(`/api/content/${selected._id}/decision`, "POST", { decision: "approve" });
                    await query.refetch();
                  }}
                >
                  Approve
                </Button>
                <Button
                  variant="danger"
                  onClick={async () => {
                    await apiSend(`/api/content/${selected._id}/decision`, "POST", { decision: "reject" });
                    await query.refetch();
                  }}
                >
                  Reject
                </Button>
                <Button
                  variant="secondary"
                  onClick={async () => {
                    const notes = window.prompt("Revision instructions");
                    if (!notes) return;
                    await apiSend(`/api/content/${selected._id}/decision`, "POST", { decision: "edit", notes });
                    await query.refetch();
                  }}
                >
                  Edit
                </Button>
                <Button
                  variant="secondary"
                  onClick={async () => {
                    await apiSend(`/api/content/${selected._id}/decision`, "POST", { decision: "regenerate" });
                    await query.refetch();
                  }}
                >
                  Regenerate
                </Button>
                {selected.status === "approved" || selected.status === "manually_published" ? (
                  <Button
                    onClick={async () => {
                      await apiSend(`/api/content/${selected._id}/decision`, "POST", {
                        decision: "publish",
                        platform: selected.platform,
                        publishedAt: new Date().toISOString(),
                      });
                      await query.refetch();
                    }}
                  >
                    Mark manually published
                  </Button>
                ) : null}
              </div>
            </Card>
            {counterpart ? (
              <Card>
                <CardTitle>Side-by-side comparison · {counterpart.platform}</CardTitle>
                <pre className="mt-3 whitespace-pre-wrap text-sm leading-6">{counterpart.fullContent}</pre>
              </Card>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
