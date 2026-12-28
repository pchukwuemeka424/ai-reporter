"use client";

import { FormEvent, use, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet, apiSend } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { ErrorNote, LoadingNote, SuccessNote, useAction } from "@/components/ui/feedback";

export default function SignOffPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [comment, setComment] = useState("");
  const query = useQuery({
    queryKey: ["signoff", token],
    queryFn: () =>
      apiGet<{
        clientName: string;
        platform: string;
        fullContent: string;
        status: string;
        expiresAt: string;
        decision?: string;
        comment?: string;
      }>(`/api/signoff?token=${token}`),
  });
  const action = useAction();

  function submit(decision: "approve" | "comment") {
    void action.run(decision, async () => {
      await apiSend("/api/signoff", "POST", { token, decision, comment });
      await query.refetch();
      return decision === "approve" ? "Approved. Thank you." : "Comment sent.";
    });
  }

  function onComment(event: FormEvent) {
    event.preventDefault();
    submit("comment");
  }

  const data = query.data;
  const closed = Boolean(data?.decision === "approve" || (data && data.status !== "pending_approval"));

  return (
    <div className="mx-auto min-h-screen max-w-2xl space-y-4 px-4 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">Review this post</h1>
      <ErrorNote error={query.error ?? action.error} />
      <SuccessNote message={action.message} />
      {query.isPending ? <LoadingNote /> : null}
      {data ? (
        <Card>
          <CardHeader>
            <CardTitle>Client sign-off</CardTitle>
            <CardDescription>
              {data.clientName} · {data.platform} · link expires {new Date(data.expiresAt).toLocaleString()}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <pre className="whitespace-pre-wrap font-sans text-sm leading-6">{data.fullContent}</pre>
            {data.comment ? <p className="mt-3 text-sm">Previous comment: {data.comment}</p> : null}
            {closed ? (
              <p className="mt-4 text-sm">This post is no longer waiting for sign-off.</p>
            ) : (
              <form className="mt-4 space-y-3" onSubmit={onComment}>
                <Textarea
                  value={comment}
                  onChange={(event) => setComment(event.target.value)}
                  placeholder="Optional comment"
                  className="min-h-24"
                />
                <div className="flex gap-2">
                  <Button type="button" disabled={action.pending !== null} onClick={() => submit("approve")}>
                    Approve this text
                  </Button>
                  <Button type="submit" variant="outline" disabled={action.pending !== null}>
                    Send comment
                  </Button>
                </div>
              </form>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
