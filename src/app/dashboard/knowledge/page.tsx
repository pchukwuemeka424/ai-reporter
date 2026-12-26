"use client";

import { FormEvent, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet, apiSend } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardTitle } from "@/components/ui/card";
import { ErrorNote, useAction } from "@/components/ui/feedback";
import { useClient, withClientId } from "@/components/dashboard/client-context";

export default function KnowledgePage() {
  const [queryText, setQueryText] = useState("");
  const { clientId } = useClient();
  const action = useAction();
  const query = useQuery({
    queryKey: ["knowledge", clientId, queryText],
    enabled: Boolean(clientId),
    queryFn: () =>
      apiGet<{
        documents: Array<{ title: string; indexingStatus: string; documentType: string; chunkCount: number }>;
        results: Array<{ title: string; text: string; score: number }>;
      }>(withClientId(`/api/knowledge${queryText ? `?q=${encodeURIComponent(queryText)}` : ""}`, clientId)),
  });

  function onUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void action.run("upload", async () => {
      await apiSend(withClientId("/api/knowledge", clientId), "POST", form);
      await query.refetch();
      return "Document indexed.";
    });
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Knowledge Base</h1>
      <ErrorNote error={query.error ?? action.error} />
      <Card>
        <CardTitle>Upload document</CardTitle>
        <form className="mt-3 flex flex-col gap-3 md:flex-row" onSubmit={onUpload}>
          <Input name="title" placeholder="Title" />
          <Input name="sourceUrl" placeholder="Public source URL (needed to cite it)" />
          <input name="file" type="file" accept=".pdf,.docx,.txt,.md,.markdown" required />
          <Button type="submit">Index document</Button>
        </form>
      </Card>
      <Card>
        <CardTitle>Search</CardTitle>
        <div className="mt-3 flex gap-2">
          <Input value={queryText} onChange={(event) => setQueryText(event.target.value)} placeholder="Semantic search" />
          <Button variant="secondary" onClick={() => query.refetch()}>
            Search
          </Button>
        </div>
        <ul className="mt-3 space-y-2 text-sm">
          {(query.data?.results ?? []).map((result) => (
            <li key={result.title + result.score}>
              <div className="font-medium">{result.title}</div>
              <div className="text-[#5b6b7c]">{result.text.slice(0, 220)}</div>
            </li>
          ))}
        </ul>
      </Card>
      <Card>
        <CardTitle>Documents</CardTitle>
        <ul className="mt-3 space-y-2 text-sm">
          {(query.data?.documents ?? []).map((document) => (
            <li key={document.title}>
              {document.title} · {document.documentType} · {document.indexingStatus} · {document.chunkCount} chunks
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
