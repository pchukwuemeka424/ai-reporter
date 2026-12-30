"use client";

import { fallbackPolling } from "@/components/dashboard/live-context";

import { FormEvent, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Lightbulb, Loader2, Sparkles } from "lucide-react";
import { apiGet, apiSend } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { ErrorNote, useAction } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { withClientId } from "@/components/dashboard/client-context";
import { cn } from "@/lib/utils";
import { useNextFreeDate } from "@/components/dashboard/generate-post";
import { formatPostDate } from "@/components/dashboard/post-status";
import type { IdeaScores } from "@/types";

interface TopicIdea {
  _id: string;
  title: string;
  description: string;
  pillarKey: string;
  status: string;
  seedTopic?: string;
  country?: string;
  audience?: string;
  hook?: string;
  discussionQuestion?: string;
  ideaScores?: IdeaScores;
  ideaReason?: string;
}

interface JobStatus {
  status: "idle" | "queued" | "running" | "completed" | "failed" | "dead_letter";
  date?: string;
  error?: string;
  needsSource?: boolean;
  step?: string;
  workerOffline?: boolean;
  draftIds?: string[];
}

const SCORE_ROWS: Array<{ key: keyof IdeaScores; label: string }> = [
  { key: "hookStrength", label: "Hook" },
  { key: "discussionPotential", label: "Discussion" },
  { key: "audienceRelevance", label: "Relevance" },
  { key: "leadPotential", label: "Leads" },
  { key: "originality", label: "Originality" },
];

function scoreTone(score: number) {
  if (score >= 75) return "bg-emerald-50 text-emerald-700";
  if (score >= 55) return "bg-amber-50 text-amber-700";
  return "bg-slate-100 text-slate-600";
}

function IdeaCard({
  idea,
  clientId,
  pillarName,
  best,
  date,
  onDrafted,
}: {
  idea: TopicIdea;
  clientId: string;
  pillarName: string;
  best: boolean;
  date?: string;
  onDrafted: (draftIds: string[]) => void;
}) {
  const action = useAction();
  const queryClient = useQueryClient();
  const [sourceUrl, setSourceUrl] = useState("");
  const statusKey = ["topic-job", clientId, idea._id];
  const job = useQuery({
    queryKey: statusKey,
    queryFn: () => apiGet<JobStatus>(withClientId(`/api/topics/${idea._id}/generate`, clientId)),
    refetchInterval: (query) => fallbackPolling(["queued", "running"].includes(query.state.data?.status ?? "") ? 3000 : false),
  });
  const status = job.data?.status ?? "idle";
  const busy = status === "queued" || status === "running";
  const done = status === "completed" || idea.status === "drafted" || idea.status === "published";
  const total = idea.ideaScores?.total ?? 0;

  function generate() {
    void action.run("generate", async () => {
      await apiSend(withClientId(`/api/topics/${idea._id}/generate`, clientId), "POST", { sourceUrl: sourceUrl.trim(), date: date || undefined });
      setSourceUrl("");
      await queryClient.invalidateQueries({ queryKey: ["jobs", clientId] });
      await queryClient.invalidateQueries({ queryKey: statusKey });
    });
  }

  // Drafts belong to the page, so tell it once when this run finishes.
  const [wasBusy, setWasBusy] = useState(false);
  if (busy && !wasBusy) setWasBusy(true);
  useEffect(() => {
    if (!wasBusy || status !== "completed") return;
    onDrafted(job.data?.draftIds ?? []);
    // Runs on the change of status only. The callback is recreated on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, wasBusy]);

  return (
    <li className="flex flex-col gap-3 rounded-xl border border-[#e7eef6] p-4 dark:border-border">
      <div className="flex items-start gap-3">
        <span
          className={cn("flex size-11 shrink-0 items-center justify-center rounded-xl text-base font-semibold tabular-nums", scoreTone(total))}
          title="Estimated score out of 100"
        >
          {total}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-[#10284a] dark:text-white">{idea.title}</h3>
          <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] font-medium">
            {best ? <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">Highest score</span> : null}
            <span className="rounded-full bg-[#eef4ff] px-2 py-0.5 text-[#1d4ed8]">{pillarName}</span>
          </div>
        </div>
      </div>

      {idea.hook ? <p className="text-sm font-medium">“{idea.hook}”</p> : null}
      <p className="text-sm text-muted-foreground">{idea.description}</p>
      <dl className="space-y-1 text-xs text-muted-foreground">
        {idea.audience ? (
          <div>
            <dt className="inline font-medium text-foreground">For: </dt>
            <dd className="inline">{idea.audience}</dd>
          </div>
        ) : null}
        {idea.discussionQuestion ? (
          <div>
            <dt className="inline font-medium text-foreground">Asks: </dt>
            <dd className="inline">{idea.discussionQuestion}</dd>
          </div>
        ) : null}
        {idea.ideaReason ? (
          <div>
            <dt className="inline font-medium text-foreground">Why this score: </dt>
            <dd className="inline">{idea.ideaReason}</dd>
          </div>
        ) : null}
      </dl>

      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        {SCORE_ROWS.map((row) => (
          <span key={row.key}>
            {row.label} <span className="font-semibold tabular-nums text-foreground">{idea.ideaScores?.[row.key] ?? 0}</span>
          </span>
        ))}
      </div>

      <div className="mt-auto space-y-2">
        <ErrorNote error={action.error ?? job.error} />
        {status === "failed" || status === "dead_letter" ? (
          <p role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm">
            {job.data?.needsSource
              ? `There was not enough evidence to write this safely. ${job.data.error ?? ""} Add a link to an article or official page about it, then try again.`
              : `No post was saved. ${job.data?.error ?? ""}`}
          </p>
        ) : null}
        {job.data?.needsSource ? (
          <Input
            type="url"
            aria-label={`Source link for ${idea.title}`}
            placeholder="https://"
            value={sourceUrl}
            onChange={(event) => setSourceUrl(event.target.value)}
          />
        ) : null}
        {busy ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {job.data?.workerOffline
              ? "Queued, but the background worker is not running. Start it with npm run worker."
              : status === "queued"
                ? `Queued${job.data?.date ? ` for ${formatPostDate(job.data.date)}` : ""}`
                : `${job.data?.step ?? "Gathering evidence"} is working`}
          </p>
        ) : done ? (
          <p role="status" className="text-sm font-medium text-emerald-700">
            Post written{job.data?.date ? ` for ${formatPostDate(job.data.date)}` : ""}. Review it below.
          </p>
        ) : (
          <Button
            size="sm"
            className="bg-[#10284a] text-white hover:bg-[#0c1f3a]"
            disabled={action.pending !== null || job.isPending || Boolean(job.data?.needsSource && !sourceUrl.trim())}
            onClick={generate}
          >
            <Sparkles className="size-4" />
            {action.pending ? "Starting…" : status === "failed" ? "Try again" : "Generate post"}
          </Button>
        )}
      </div>
    </li>
  );
}

export function TopicPicker({
  clientId,
  pillars,
  onDrafted,
}: {
  clientId: string;
  pillars: Array<{ key: string; name: string }>;
  onDrafted: (draftIds: string[]) => void;
}) {
  const action = useAction();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ topic: "", sourceUrl: "" });
  const ideasKey = ["topic-ideas", clientId];
  const ideas = useQuery({
    queryKey: ideasKey,
    enabled: Boolean(clientId),
    queryFn: () => apiGet<{ items: TopicIdea[] }>(withClientId("/api/topics/ideas", clientId)),
  });
  const items = ideas.data?.items ?? [];
  const free = useNextFreeDate(clientId, items.length > 0);
  const [date, setDate] = useState("");

  function submit(event: FormEvent) {
    event.preventDefault();
    void action.run("ideas", async () => {
      const result = await apiSend<{ items: TopicIdea[] }>(withClientId("/api/topics/ideas", clientId), "POST", {
        topic: form.topic.trim(),
        sourceUrl: form.sourceUrl.trim(),
      });
      queryClient.setQueryData(ideasKey, result);
    });
  }

  return (
    <section
      aria-labelledby="topic-picker-title"
      className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card"
    >
      <h2 id="topic-picker-title" className="flex items-center gap-2 text-sm font-semibold text-[#10284a] dark:text-white">
        <Lightbulb className="size-4 text-[#2563eb]" />
        Create from a topic
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Enter a rough topic. You get different versions of it with scores, then choose the one to write.
      </p>

      <form onSubmit={submit} className="mt-4 grid gap-3 @3xl/main:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_auto] @3xl/main:items-end">
        <div className="grid gap-1.5">
          <Label htmlFor="picker-topic">Topic</Label>
          <Input
            id="picker-topic"
            required
            minLength={4}
            maxLength={300}
            placeholder="Security risks of vibe coded websites"
            value={form.topic}
            onChange={(event) => setForm((current) => ({ ...current, topic: event.target.value }))}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="picker-source">Source link (optional)</Label>
          <Input
            id="picker-source"
            type="url"
            placeholder="https://"
            value={form.sourceUrl}
            onChange={(event) => setForm((current) => ({ ...current, sourceUrl: event.target.value }))}
          />
        </div>
        <Button type="submit" disabled={!clientId || action.pending !== null}>
          {action.pending ? <Loader2 className="size-4 animate-spin" /> : <Lightbulb className="size-4" />}
          {action.pending ? "Thinking…" : "Suggest topics"}
        </Button>
      </form>

      <div className="mt-3">
        <ErrorNote error={action.error ?? ideas.error} />
      </div>

      {items.length ? (
        <div className="mt-4">
          <p className="mb-3 text-xs text-muted-foreground">
            {items[0].seedTopic ? `Versions of “${items[0].seedTopic}”. ` : ""}
            Scores are the AI editor&apos;s estimates. An idea reaches the calendar only after its post passes review.
          </p>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Label htmlFor="picker-date">Date for the post</Label>
            <Input id="picker-date" type="date" className="w-44" value={date || free.data?.nextFreeDate || ""} onChange={(event) => setDate(event.target.value)} />
            <span className="text-xs text-muted-foreground">{date ? "One post per day." : "The next free date. One post per day."}</span>
          </div>
          <ul className="grid gap-3 @3xl/main:grid-cols-2 @5xl/main:grid-cols-3">
            {items.map((idea, index) => (
              <IdeaCard
                key={idea._id}
                idea={idea}
                clientId={clientId}
                best={index === 0}
                date={date}
                pillarName={pillars.find((pillar) => pillar.key === idea.pillarKey)?.name ?? idea.pillarKey}
                onDrafted={(ids) => {
                  setDate("");
                  onDrafted(ids);
                }}
              />
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
