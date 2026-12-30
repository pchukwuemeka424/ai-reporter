"use client";

import { fallbackPolling } from "@/components/dashboard/live-context";

import { FormEvent, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import {
  Check,
  CheckCircle2,
  Clock3,
  Columns2,
  FileText,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { apiGet, apiSend } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { ErrorNote, LoadingNote, SuccessNote, useAction } from "@/components/ui/feedback";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";
import { WritingBadge, WritingScore } from "@/components/dashboard/writing-score";
import { ImprovePost, ImprovementTracker } from "@/components/dashboard/improve-post";
import { CharCount, DeletePostDialog } from "@/components/dashboard/post-panel";
import { formatPostDate, isRevising, PostError, PostMeta, StatusBadge, useRefreshPosts } from "@/components/dashboard/post-status";
import { MAX_POST_LENGTH } from "@/lib/content/post-state";

type ApprovalTab = "pending" | "approved" | "revision" | "rejected" | "all";
type SortKey = "newest" | "oldest";

interface QualityScores {
  factualAccuracy?: number;
  depth?: number;
  timeliness?: number;
  engagement?: number;
  originality?: number;
  clarity?: number;
  sourceQuality?: number;
  total?: number;
  writingScore?: number;
  grammarIssues?: string[];
}

interface DraftItem {
  id: string;
  platforms: string[];
  scheduledDate?: string;
  approvalStatus?: string;
  approvalSource?: string;
  approvedAt?: string;
  publishingStatus?: string;
  error?: string;
  previous?: { revisionNumber: number; fullContent: string };
  status: string;
  fullContent: string;
  hashtags: string[];
  qualityScores?: QualityScores;
  scoreOutdated?: boolean;
  sourceReferences: Array<{ title: string; url: string; publisher: string }>;
  factCheckPassed: boolean;
  safetyPassed: boolean;
  editorialNotes?: string;
  revisionNumber: number;
  createdAt?: string;
  updatedAt?: string;
}

interface TopicItem {
  topicId: string;
  title: string;
  pillarKey: string;
  pillarName: string;
  updatedAt: string;
  drafts: DraftItem[];
}

interface ApprovalsPayload {
  stats: {
    pendingReview: number;
    approved: number;
    approvedChangePct: number | null;
    inRevision: number;
    rejectedThisMonth: number;
    publishedManual: number;
    allDrafts: number;
  };
  items: TopicItem[];
}

const QUALITY_ROWS = [
  { key: "depth", label: "Depth", weight: 25 },
  { key: "factualAccuracy", label: "Factual accuracy", weight: 20 },
  { key: "originality", label: "Originality", weight: 20 },
  { key: "engagement", label: "Engagement", weight: 10 },
  { key: "clarity", label: "Clarity", weight: 10 },
  { key: "sourceQuality", label: "Source quality", weight: 10 },
  { key: "timeliness", label: "Timeliness", weight: 5 },
] as const;

const FAILED = ["fact_check_failed", "safety_failed", "quality_failed"];

function matchesTab(status: string, tab: ApprovalTab) {
  if (tab === "all") return true;
  if (tab === "pending") return status === "pending_approval";
  if (tab === "approved") return status === "approved";
  if (tab === "revision") return status === "revision_requested" || status === "regenerating";
  return status === "rejected";
}

function QualityRing({ score }: { score: number | null }) {
  const value = score ?? 0;
  const radius = 34;
  const circ = 2 * Math.PI * radius;
  const offset = circ - (Math.max(0, Math.min(100, value)) / 100) * circ;
  return (
    <div className="relative mx-auto size-24">
      <svg viewBox="0 0 80 80" className="size-24 -rotate-90">
        <circle cx="40" cy="40" r={radius} fill="none" stroke="#e2e8f0" strokeWidth="7" />
        <circle
          cx="40"
          cy="40"
          r={radius}
          fill="none"
          stroke="#22c55e"
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={score == null ? circ : offset}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <div className="text-xl font-semibold tabular-nums">{score == null ? "—" : Math.round(score)}</div>
        <div className="text-[10px] text-muted-foreground">/100</div>
      </div>
    </div>
  );
}

function wordCount(text: string) {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

export default function ApprovalsPage() {
  const { clientId } = useClient();
  const hydrated = useHydrated();
  const action = useAction();
  const refresh = useRefreshPosts(clientId);
  const query = useQuery({
    queryKey: ["approvals-board", clientId],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<ApprovalsPayload>(withClientId("/api/approvals", clientId)),
    refetchInterval: (current) =>
      fallbackPolling(current.state.data?.stats.inRevision ? 4000 : current.state.data?.items.some((item) =>
        item.drafts.some((draft) => draft.scoreOutdated || typeof draft.qualityScores?.writingScore !== "number"),
      )
        ? 15000
        : false),
  });

  const [tab, setTab] = useState<ApprovalTab>("pending");
  const [sort, setSort] = useState<SortKey>("newest");
  const [selectedTopicId, setSelectedTopicId] = useState("");
  const [improvingId, setImprovingId] = useState("");
  const [selectedDraftId, setSelectedDraftId] = useState("");
  const [compareOpen, setCompareOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editNotes, setEditNotes] = useState("");
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [text, setText] = useState<{ id: string; value: string } | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const stats = query.data?.stats;
  const items = useMemo(() => query.data?.items ?? [], [query.data?.items]);
  const visible = useMemo(() => {
    const filtered = items.filter((item) => item.drafts.some((draft) => matchesTab(draft.status, tab)));
    return filtered.sort((a, b) => {
      const delta = (a.drafts[0]?.scheduledDate ?? "").localeCompare(b.drafts[0]?.scheduledDate ?? "");
      return sort === "newest" ? -delta : delta;
    });
  }, [items, sort, tab]);

  const selectedTopic = visible.find((item) => item.topicId === selectedTopicId || item.topicId === selectedDraftId) ?? visible[0];
  const selectedDraft = selectedTopic?.drafts[0];
  const editing = text && text.id === selectedDraft?.id ? text.value : null;

  const counts = {
    pending: items.filter((item) => item.drafts.some((draft) => draft.status === "pending_approval")).length,
    approved: items.filter((item) => item.drafts.some((draft) => draft.status === "approved")).length,
    revision: items.filter((item) => item.drafts.some((draft) => draft.status === "revision_requested" || draft.status === "regenerating")).length,
    rejected: items.filter((item) => item.drafts.some((draft) => draft.status === "rejected")).length,
    all: items.length,
  };

  const approvedHint =
    stats?.approvedChangePct == null
      ? "Approved drafts"
      : `${stats.approvedChangePct > 0 ? "↑" : stats.approvedChangePct < 0 ? "↓" : "→"} ${Math.abs(stats.approvedChangePct)}% vs last month`;

  function decide(name: string, body: Record<string, unknown>, done: string) {
    if (!selectedDraft) return;
    void action.run(name, async () => {
      await apiSend(withClientId(`/api/content/${selectedDraft.id}/decision`, clientId), "POST", body);
      await refresh();
      return done;
    });
  }

  function submitEdit(event: FormEvent) {
    event.preventDefault();
    if (!editNotes.trim()) return;
    decide("edit", { decision: "edit", notes: editNotes.trim() }, "Revision queued.");
    setEditOpen(false);
    setEditNotes("");
  }

  const words = wordCount(selectedDraft?.fullContent ?? "");
  const readMins = Math.max(1, Math.ceil(words / 200));
  const pendingApproval = selectedDraft?.status === "pending_approval";
  const failed = selectedDraft ? FAILED.includes(selectedDraft.status) : false;
  const canReview = Boolean(pendingApproval || failed);
  const canEditText = canReview || selectedDraft?.status === "approved";
  const canRegenerate = canReview || selectedDraft?.status === "rejected";

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#10284a] dark:text-white">Approvals</h1>
        <p className="mt-1 text-sm text-muted-foreground">Review each daily post. One approval covers both LinkedIn and Facebook.</p>
      </div>

      {improvingId ? (
        <ImprovementTracker
          key={improvingId}
          clientId={clientId}
          draftId={improvingId}
          onCompleted={(id) => {
            setTab("pending");
            setSelectedTopicId(id);
            setSelectedDraftId(id);
          }}
          onFinished={() => setImprovingId("")}
        />
      ) : null}
      <ErrorNote error={query.error ?? action.error} />
      <SuccessNote message={action.message} />
      {clientId && query.isPending ? <LoadingNote label="Loading approvals…" /> : null}

      <div className="grid gap-3 sm:grid-cols-2 @3xl/main:grid-cols-5">
        {[
          { label: "Pending Review", value: stats?.pendingReview ?? "—", hint: "Awaiting your decision", icon: FileText, tone: "bg-[#e8f1ff] text-[#2563eb]" },
          { label: "Approved", value: stats?.approved ?? "—", hint: approvedHint, icon: CheckCircle2, tone: "bg-[#e9f9ef] text-[#16a34a]" },
          { label: "In Revision", value: stats?.inRevision ?? "—", hint: "Changes requested", icon: Pencil, tone: "bg-[#f3eefe] text-[#7c3aed]" },
          { label: "Rejected", value: stats?.rejectedThisMonth ?? "—", hint: "This month", icon: X, tone: "bg-[#fdecec] text-[#dc2626]" },
          { label: "Published", value: stats?.publishedManual ?? "—", hint: "All time", icon: CheckCircle2, tone: "bg-[#e8f1ff] text-[#2563eb]" },
        ].map((card) => (
          <div key={card.label} className="flex items-center gap-3 rounded-2xl border border-[#e7eef6] bg-white px-3 py-3 shadow-xs dark:border-border dark:bg-card">
            <div className={cn("flex size-10 items-center justify-center rounded-xl", card.tone)}>
              <card.icon className="size-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs text-muted-foreground">{card.label}</div>
              <div className="text-2xl leading-none font-semibold tabular-nums text-[#10284a] dark:text-white">{card.value}</div>
              <div className="mt-1 truncate text-[11px] text-emerald-600">{card.hint}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1 rounded-full bg-[#f4f7fb] p-1">
          {(
            [
              ["pending", `Pending (${counts.pending})`, Clock3],
              ["approved", `Approved (${counts.approved})`, CheckCircle2],
              ["revision", `In Revision (${counts.revision})`, Pencil],
              ["rejected", `Rejected (${counts.rejected})`, X],
              ["all", `All Posts (${counts.all})`, FileText],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium",
                tab === key ? "bg-[#10284a] text-white" : "text-slate-600",
              )}
            >
              <Icon className="size-3.5" />
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <NativeSelect value={sort} onChange={(event) => setSort(event.target.value as SortKey)} aria-label="Sort drafts">
            <option value="newest">Sort: Newest</option>
            <option value="oldest">Oldest</option>
          </NativeSelect>
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @4xl/main:grid-cols-[260px_minmax(0,1fr)_260px]">
        <section className="space-y-2">
          {visible.map((item) => {
            const draft = item.drafts.find((entry) => matchesTab(entry.status, tab)) ?? item.drafts[0];
            const active = selectedTopic?.topicId === item.topicId;
            return (
              <button
                key={item.topicId}
                type="button"
                onClick={() => {
                  setSelectedTopicId(item.topicId);
                  setSelectedDraftId(draft?.id ?? "");
                }}
                className={cn(
                  "flex w-full items-start gap-3 rounded-2xl border bg-white p-3 text-left shadow-xs dark:bg-card",
                  active ? "border-[#93c5fd] bg-[#f8fbff]" : "border-[#e7eef6]",
                )}
              >
                <div className="w-9 shrink-0 text-center">
                  <div className="text-[10px] text-muted-foreground uppercase">{formatPostDate(draft?.scheduledDate, "MMM")}</div>
                  <div className="text-lg leading-6 font-semibold text-[#10284a] dark:text-white">{formatPostDate(draft?.scheduledDate, "d")}</div>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="line-clamp-2 text-sm font-medium text-[#10284a] dark:text-white">{item.title}</div>
                  <div className="mt-1 text-[11px] text-[#1d4ed8]">{item.pillarName}</div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="flex flex-wrap items-center gap-2">
                      {draft ? <StatusBadge post={draft} compact /> : null}
                      {draft ? <WritingBadge score={draft.qualityScores?.writingScore} outdated={draft.scoreOutdated} /> : null}
                    </span>
                  </div>
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <span
                      role="button"
                      tabIndex={0}
                      className="rounded-md p-1 text-muted-foreground hover:bg-slate-100"
                      aria-label={`Actions for ${item.title}`}
                      onClick={(event) => event.stopPropagation()}
                    >
                      <MoreHorizontal className="size-4" />
                    </span>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onClick={() => {
                        setSelectedTopicId(item.topicId);
                        setSelectedDraftId(draft?.id ?? "");
                      }}
                    >
                      Open draft
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </button>
            );
          })}
          {query.isSuccess && visible.length === 0 ? (
            <div className="rounded-2xl border border-[#e7eef6] bg-white p-6 text-sm text-muted-foreground">No drafts in this view.</div>
          ) : null}
        </section>

        <section className="rounded-2xl border border-[#e7eef6] bg-white shadow-xs dark:border-border dark:bg-card">
          {selectedDraft && selectedTopic ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eef3f8] px-4 py-3">
                <PostMeta post={selectedDraft} />
                <Button variant="outline" className="h-8 rounded-full px-3 text-xs" disabled={!selectedDraft.previous} onClick={() => setCompareOpen(true)}>
                  <Columns2 className="size-3.5" />
                  Compare
                </Button>
              </div>
              <div className="px-5 py-4">
                <h2 className="text-xl font-semibold text-[#10284a] dark:text-white">{selectedTopic.title}</h2>
                {failed ? (
                  <p className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm">
                    This draft did not pass its checks, so it cannot be approved yet. {selectedDraft.editorialNotes}
                  </p>
                ) : null}
                <div className="mt-3 space-y-2 empty:hidden">
                  <PostError error={selectedDraft.error} />
                  {isRevising(selectedDraft.status) ? <LoadingNote label="Writing a new version. The current text stays until the new one passes review." /> : null}
                </div>
                {editing !== null ? (
                  <form
                    className="mt-4 flex flex-col gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void action.run("text", async () => {
                        await apiSend(withClientId(`/api/content/${selectedDraft.id}`, clientId), "PATCH", { fullContent: editing });
                        setText(null);
                        if (selectedDraft.status === "approved") {
                          setTab("pending");
                          setSelectedTopicId(selectedDraft.id);
                        }
                        await refresh();
                        return "Saved.";
                      });
                    }}
                  >
                    <Textarea aria-label="Post text" className="min-h-96 leading-6" value={editing} onChange={(event) => setText({ id: selectedDraft.id, value: event.target.value })} />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CharCount text={editing} />
                      <div className="flex gap-2">
                        <Button type="button" variant="outline" onClick={() => setText(null)}>Cancel</Button>
                        <Button type="submit" disabled={action.pending !== null || editing.trimEnd().length > MAX_POST_LENGTH}>Save changes</Button>
                      </div>
                    </div>
                  </form>
                ) : (
                  <pre className="mt-4 whitespace-pre-wrap font-sans text-sm leading-7 text-[#10284a] dark:text-white">{selectedDraft.fullContent}</pre>
                )}
                {selectedDraft.hashtags.length ? (
                  <p className="mt-4 text-sm text-[#1d4ed8]">{selectedDraft.hashtags.join(" ")}</p>
                ) : null}
              </div>
            </>
          ) : (
            <div className="flex min-h-[360px] items-center justify-center p-8 text-sm text-muted-foreground">
              {query.isSuccess ? "No drafts are waiting in this view." : "Select a draft to review."}
            </div>
          )}
        </section>

        <aside className="space-y-4">
          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 text-sm font-semibold">Editorial Score</div>
            <QualityRing score={selectedDraft?.qualityScores?.total ?? null} />
            <ul className="mt-4 space-y-2">
              {QUALITY_ROWS.map((row) => {
                const raw = selectedDraft?.qualityScores?.[row.key];
                const earned = raw == null ? null : Math.round((raw / 100) * row.weight);
                return (
                  <li key={row.key} className="flex items-center gap-2 text-sm">
                    <CheckCircle2 className={cn("size-4", earned == null ? "text-slate-300" : "text-emerald-500")} />
                    <span className="flex-1">{row.label}</span>
                    <span className="tabular-nums text-muted-foreground">{earned == null ? "—" : `${earned}/${row.weight}`}</span>
                  </li>
                );
              })}
            </ul>
            {selectedDraft ? (
              <WritingScore
                score={selectedDraft.qualityScores?.writingScore}
                grammarIssues={selectedDraft.qualityScores?.grammarIssues}
                outdated={selectedDraft.scoreOutdated}
              />
            ) : null}
            {selectedDraft ? (
              <ImprovePost
                key={selectedDraft.id}
                clientId={clientId}
                draftId={selectedDraft.id}
                className="mt-3"
                disabled={action.pending !== null}
                onStarted={setImprovingId}
              />
            ) : null}
            <dl className="mt-4 space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Topic</dt>
                <dd className="max-w-[150px] truncate text-right">{selectedTopic?.title ?? "—"}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Pillar</dt>
                <dd className="max-w-[150px] truncate text-right text-[#1d4ed8]">{selectedTopic?.pillarName ?? "—"}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Generated</dt>
                <dd>{hydrated && selectedDraft?.createdAt ? format(new Date(selectedDraft.createdAt), "d MMM yyyy, HH:mm") : "—"}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Est. Read Time</dt>
                <dd>{selectedDraft ? `${readMins} min (${words} words)` : "—"}</dd>
              </div>
            </dl>
          </section>

          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm font-semibold">Sources ({selectedDraft?.sourceReferences.length ?? 0})</div>
              <button type="button" className="text-xs font-medium text-[#1d4ed8] hover:underline" onClick={() => setSourcesOpen(true)}>
                View All
              </button>
            </div>
            <ul className="space-y-3">
              {(selectedDraft?.sourceReferences ?? []).slice(0, 3).map((source) => (
                <li key={`${source.url}-${source.title}`} className="flex items-start gap-2">
                  <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#eef4ff] text-[10px] font-semibold text-[#1d4ed8]">
                    {(source.publisher || "S").slice(0, 4).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{source.title}</div>
                    <a className="block truncate text-xs text-[#1d4ed8] hover:underline" href={source.url} target="_blank" rel="noreferrer">
                      {source.publisher || source.url}
                    </a>
                  </div>
                </li>
              ))}
              {selectedDraft && selectedDraft.sourceReferences.length === 0 ? (
                <li className="text-sm text-muted-foreground">No sources attached to this draft.</li>
              ) : null}
            </ul>
          </section>

          <div className="grid grid-cols-2 gap-2">
            <Button
              className="bg-emerald-500 text-white hover:bg-emerald-600"
              disabled={!pendingApproval || editing !== null || action.pending !== null}
              onClick={() => decide("approve", { decision: "approve" }, "Approved.")}
            >
              <Check className="size-4" />
              {action.pending === "approve" ? "Approving…" : "Approve"}
            </Button>
            <Button
              variant="outline"
              className="border-[#bfdbfe] bg-[#eff6ff] text-[#1d4ed8] hover:bg-[#dbeafe]"
              disabled={!canReview || editing !== null || action.pending !== null}
              onClick={() => setEditOpen(true)}
            >
              <Pencil className="size-4" />
              Request Edit
            </Button>
            <Button variant="outline" disabled={!canRegenerate || editing !== null || action.pending !== null} onClick={() => decide("regenerate", { decision: "regenerate" }, "Revision queued.")}>
              <RefreshCw className="size-4" />
              Regenerate
            </Button>
            <Button
              variant="outline"
              className="border-red-200 bg-red-50 text-red-600 hover:bg-red-100"
              disabled={!canReview || editing !== null || action.pending !== null}
              onClick={() => decide("reject", { decision: "reject" }, "Rejected.")}
            >
              <X className="size-4" />
              Reject
            </Button>
            <Button variant="outline" disabled={!canEditText || editing !== null || action.pending !== null} onClick={() => selectedDraft && setText({ id: selectedDraft.id, value: selectedDraft.fullContent })}>
              <Pencil className="size-4" />
              Edit text
            </Button>
            <Button variant="destructive" disabled={!selectedDraft || action.pending !== null} onClick={() => setDeleteOpen(true)}>
              <Trash2 className="size-4" />
              Delete
            </Button>
          </div>
        </aside>
      </div>

      <Dialog open={compareOpen} onOpenChange={setCompareOpen}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Compare versions</DialogTitle>
            <DialogDescription>The previous version of this post beside the current one.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 md:grid-cols-2">
            {(selectedDraft?.previous ? [selectedDraft.previous, selectedDraft] : []).map((version) => (
              <div key={version.revisionNumber} className="rounded-xl border p-3">
                <div className="mb-2 text-sm font-medium">Version {version.revisionNumber}{version === selectedDraft ? " (current)" : ""}</div>
                <pre className="max-h-80 overflow-y-auto whitespace-pre-wrap font-sans text-sm leading-6">{version.fullContent}</pre>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <DeletePostDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        date={selectedDraft?.scheduledDate}
        pending={action.pending === "delete"}
        onConfirm={() => {
          if (!selectedDraft) return;
          void action.run("delete", async () => {
            try {
              await apiSend(withClientId(`/api/content/${selectedDraft.id}`, clientId), "DELETE");
            } finally {
              setDeleteOpen(false);
            }
            await refresh();
            return "Post deleted.";
          });
        }}
      />

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={submitEdit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Request Edit</DialogTitle>
              <DialogDescription>Describe what should change. The draft stays unpublished until you approve it.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor="edit-notes">Revision notes</Label>
              <Textarea id="edit-notes" value={editNotes} onChange={(event) => setEditNotes(event.target.value)} required minLength={4} />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={action.pending !== null}>
                Queue revision
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={sourcesOpen} onOpenChange={setSourcesOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Sources</DialogTitle>
            <DialogDescription>Research used for this draft.</DialogDescription>
          </DialogHeader>
          <ul className="max-h-80 space-y-3 overflow-y-auto">
            {(selectedDraft?.sourceReferences ?? []).map((source) => (
              <li key={`${source.url}-${source.title}`}>
                <div className="text-sm font-medium">{source.title}</div>
                <a className="text-xs text-[#1d4ed8] hover:underline" href={source.url} target="_blank" rel="noreferrer">
                  {source.url}
                </a>
              </li>
            ))}
            {selectedDraft && selectedDraft.sourceReferences.length === 0 ? (
              <li className="text-sm text-muted-foreground">No sources attached to this draft.</li>
            ) : null}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}
