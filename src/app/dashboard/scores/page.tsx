"use client";

import { fallbackPolling } from "@/components/dashboard/live-context";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { ChevronDown, ChevronUp, RefreshCw } from "lucide-react";
import { apiGet, apiSend } from "@/lib/api/client";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { PageHeader } from "@/components/dashboard/page-header";
import { ImprovePost } from "@/components/dashboard/improve-post";
import type { ImprovementState } from "@/lib/content/improvement";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ErrorNote, LoadingNote, SuccessNote, useAction } from "@/components/ui/feedback";
import { useHydrated } from "@/hooks/use-hydrated";
import { MIN_WRITING_SCORE } from "@/lib/content/editorial";
import { cn } from "@/lib/utils";
import type { QualityScores } from "@/types";

interface Post {
  id: string;
  title: string;
  platform: "facebook" | "linkedin";
  fullContent: string;
  hashtags: string[];
  status: string;
  revisionNumber: number;
  qualityScores: Partial<QualityScores> | null;
  notes: string;
  scoredAt: string | null;
  createdAt: string;
  factCheckPassed: boolean;
  safetyPassed: boolean;
  outdated: boolean;
  active: boolean;
  queued: boolean;
  error: string;
  current: boolean;
  passed: boolean;
  previousWritingScore?: number | null;
  improvement: ImprovementState;
}

interface ScoresPayload {
  items: Post[];
  total: number;
  page: number;
  pages: number;
  summary: {
    total: number;
    scored: number;
    unscored: number;
    passed: number;
    needsImprovement: number;
    average: number | null;
    inProgress: number;
    improving: number;
  };
}

const CRITERIA = [
  ["factualAccuracy", "Factual accuracy"],
  ["timeliness", "Relevance & timeliness"],
  ["engagement", "Engagement potential"],
  ["originality", "Originality"],
  ["clarity", "Clarity"],
  ["sourceQuality", "Source quality"],
] as const;

function statusLabel(status: string) {
  if (status === "pending_approval") return "Pending approval";
  if (status === "manually_published") return "Published";
  const text = status.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export default function PostScoresPage() {
  const { clientId } = useClient();
  return <ClientPostScores key={clientId} clientId={clientId} />;
}

function ClientPostScores({ clientId }: { clientId: string }) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [platform, setPlatform] = useState("all");
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string | null>(null);

  const params = new URLSearchParams({ platform, filter, search, sort, page: String(page) });
  const query = useQuery({
    queryKey: ["post-scores", clientId, platform, filter, search, sort, page],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<ScoresPayload>(withClientId(`/api/content/scores?${params}`, clientId)),
    refetchInterval: (current) => {
      const summary = current.state.data?.summary;
      return fallbackPolling(summary && (summary.inProgress > 0 || summary.unscored > 0 || summary.improving > 0) ? 3000 : 15000);
    },
  });
  const data = query.data;
  const summary = data?.summary;

  function score(mode: "unscored" | "all" | "single", draftId?: string) {
    if (mode === "all" && !window.confirm(`Score all ${summary?.total ?? 0} posts again? This uses your AI provider for every post.`)) {
      return;
    }
    void action.run(draftId ?? mode, async () => {
      const result = await apiSend<{ queued: number }>(
        withClientId("/api/content/scores", clientId),
        "POST",
        draftId ? { mode, draftId } : { mode },
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["post-scores", clientId] }),
        queryClient.invalidateQueries({ queryKey: ["drafts", clientId] }),
        queryClient.invalidateQueries({ queryKey: ["approvals-board", clientId] }),
      ]);
      if (result.queued === 0) return "No posts needed scoring.";
      return `Scoring started for ${result.queued} ${result.queued === 1 ? "post" : "posts"}.`;
    });
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader
        title="Post Scores"
        description="See how every generated post scores for writing and overall quality, including earlier revisions."
        actions={
          <>
            <Button
              variant="outline"
              size="lg"
              disabled={!summary?.total || action.pending !== null || Boolean(summary.inProgress)}
              onClick={() => score("all")}
            >
              <RefreshCw />
              Rescore all posts
            </Button>
            <Button
              size="lg"
              disabled={!summary?.unscored || action.pending !== null || Boolean(summary.inProgress)}
              onClick={() => score("unscored")}
            >
              Score unscored posts{summary?.unscored ? ` (${summary.unscored})` : ""}
            </Button>
          </>
        }
      />

      <ErrorNote error={query.error ?? action.error} />
      {summary?.inProgress ? (
        <p role="status" className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-200">
          Scoring {summary.inProgress} {summary.inProgress === 1 ? "post" : "posts"}. Scores appear here as each post is reviewed.
        </p>
      ) : (
        <SuccessNote message={action.message.startsWith("Scoring started") ? "Scoring finished." : action.message} />
      )}

      <div className="grid grid-cols-2 gap-3 @3xl/main:grid-cols-5">
        {[
          { label: "Total posts", value: summary?.total ?? "—" },
          { label: "Scored", value: summary ? `${summary.scored} / ${summary.total}` : "—" },
          { label: "Average writing score", value: summary?.average != null ? `${summary.average}/10` : "—" },
          { label: `Writing ${MIN_WRITING_SCORE}/10 or higher`, value: summary?.passed ?? "—" },
          { label: "Needs improvement", value: summary?.needsImprovement ?? "—" },
        ].map((item) => (
          <div key={item.label} className="rounded-2xl border bg-card p-4">
            <div className="text-sm text-muted-foreground">{item.label}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{item.value}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        <Input
          aria-label="Search posts"
          placeholder="Search posts…"
          className="min-w-0 flex-1 basis-full sm:basis-48"
          value={search}
          maxLength={200}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
        />
        <NativeSelect
          aria-label="Platform filter"
          value={platform}
          onChange={(event) => {
            setPlatform(event.target.value);
            setPage(1);
          }}
        >
          <option value="all">All platforms</option>
          <option value="linkedin">LinkedIn</option>
          <option value="facebook">Facebook</option>
        </NativeSelect>
        <NativeSelect
          aria-label="Score filter"
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value);
            setPage(1);
          }}
        >
          <option value="all">All scores</option>
          <option value="passed">Meets writing standard</option>
          <option value="needs_improvement">Needs improvement</option>
          <option value="unscored">Needs scoring</option>
        </NativeSelect>
        <NativeSelect
          aria-label="Sort posts"
          value={sort}
          onChange={(event) => {
            setSort(event.target.value);
            setPage(1);
          }}
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="lowest">Lowest writing score</option>
          <option value="highest">Highest writing score</option>
        </NativeSelect>
      </div>

      {query.isPending && clientId ? <LoadingNote label="Loading post scores…" /> : null}

      <div className="space-y-3">
        {data?.items.map((post) => (
          <PostCard
            key={post.id}
            clientId={clientId}
            post={post}
            onImproved={(id) => setExpanded(id)}
            expanded={expanded === post.id}
            onToggle={() => setExpanded(expanded === post.id ? null : post.id)}
            onScore={() => score("single", post.id)}
            disabled={action.pending !== null || post.active || post.queued}
          />
        ))}
      </div>

      {data && data.items.length === 0 ? (
        <div className="rounded-2xl border bg-card p-8 text-center text-sm text-muted-foreground">
          {summary?.total ? "No posts match these filters." : "No generated posts yet. Posts will appear here after they are generated."}
        </div>
      ) : null}

      {data && data.pages > 1 ? (
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="text-muted-foreground">
            Page {data.page} of {data.pages} · {data.total} posts
          </span>
          <div className="flex gap-2">
            <Button variant="outline" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>
              Previous
            </Button>
            <Button variant="outline" disabled={data.page >= data.pages} onClick={() => setPage(data.page + 1)}>
              Next
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function PostCard({
  clientId,
  post,
  expanded,
  onToggle,
  onScore,
  onImproved,
  disabled,
}: {
  clientId: string;
  post: Post;
  expanded: boolean;
  onToggle: () => void;
  onScore: () => void;
  onImproved: (id: string) => void;
  disabled: boolean;
}) {
  const hydrated = useHydrated();
  const writing = post.qualityScores?.writingScore;
  const notes = post.notes
    .split(" | ")
    .map((note) => note.trim())
    .filter(Boolean);

  return (
    <article className="min-w-0 rounded-2xl border bg-card p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <h2 className="font-medium break-words">{post.title}</h2>
          <div className="mt-1 flex flex-wrap gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span>{post.platform === "linkedin" ? "LinkedIn" : "Facebook"}</span>
            <span>·</span>
            <span>Revision {post.revisionNumber}</span>
            <span>·</span>
            <span>{statusLabel(post.status)}</span>
            {hydrated && post.createdAt ? (
              <>
                <span>·</span>
                <span>{format(new Date(post.createdAt), "d MMM yyyy")}</span>
              </>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <div>
            <div className="text-xs text-muted-foreground">Writing</div>
            {post.active || post.queued ? (
              <div className="text-sm font-medium text-blue-600 dark:text-blue-400">
                {post.active ? "Scoring…" : "Queued"}
              </div>
            ) : typeof writing === "number" ? (
              <div
                className={cn(
                  "text-lg font-semibold tabular-nums",
                  post.outdated
                    ? "text-muted-foreground"
                    : post.passed
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-amber-600 dark:text-amber-400",
                )}
              >
                {writing}/10
                {post.outdated ? <span className="ml-1 text-xs font-normal">Outdated</span> : null}
                {typeof post.previousWritingScore === "number" ? (
                  <span className="ml-1 text-xs font-normal text-muted-foreground">
                    (previous: {post.previousWritingScore}/10)
                  </span>
                ) : null}
              </div>
            ) : (
              <div className="text-sm text-muted-foreground">Not scored</div>
            )}
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Overall quality</div>
            <div className="text-lg font-semibold tabular-nums">
              {typeof post.qualityScores?.total === "number" ? `${post.qualityScores.total}/100` : "—"}
            </div>
          </div>
          <Button variant="outline" onClick={onToggle} aria-expanded={expanded} aria-controls={`post-${post.id}`}>
            {expanded ? "Hide details" : "View details"}
            {expanded ? <ChevronUp /> : <ChevronDown />}
          </Button>
        </div>
      </div>

      <ImprovePost
        clientId={clientId}
        draftId={post.id}
        state={post.improvement}
        onCompleted={onImproved}
        className="mt-3"
      />

      {post.error ? <p className="mt-2 text-sm text-destructive">{post.error}</p> : null}

      {expanded ? (
        <div id={`post-${post.id}`} className="mt-4 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 border-t pt-4 @3xl/main:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="min-w-0">
            <h3 className="mb-2 text-sm font-semibold">Post</h3>
            <div className="text-sm leading-7 whitespace-pre-wrap break-words">{post.fullContent}</div>
          </div>
          <div className="min-w-0 space-y-4">
            {post.outdated ? (
              <p className="rounded-lg bg-amber-500/10 p-3 text-sm">
                This post was edited after it was scored. The scores shown are for the previous text.
              </p>
            ) : null}
            <div>
              <h3 className="mb-2 text-sm font-semibold">Quality breakdown</h3>
              <dl className="space-y-1.5 text-sm">
                {CRITERIA.map(([key, label]) => (
                  <div key={key} className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="tabular-nums">
                      {typeof post.qualityScores?.[key] === "number" ? `${post.qualityScores[key]}/100` : "—"}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="rounded-full bg-muted px-2 py-1">
                Fact check: {post.factCheckPassed ? "Passed" : "Failed"}
              </span>
              <span className="rounded-full bg-muted px-2 py-1">Safety: {post.safetyPassed ? "Passed" : "Failed"}</span>
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold">Reviewer feedback</h3>
              {notes.length ? (
                <ul className="list-disc space-y-1 pl-4 text-sm break-words">
                  {notes.map((note, index) => (
                    <li key={index}>{note}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No reviewer feedback.</p>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button variant="outline" disabled={disabled} onClick={onScore}>
                <RefreshCw />
                {post.current ? "Rescore post" : "Score post"}
              </Button>
              {hydrated && post.scoredAt ? (
                <span className="text-xs text-muted-foreground">
                  Scored {format(new Date(post.scoredAt), "d MMM yyyy, HH:mm")}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </article>
  );
}
