"use client";

import { fallbackPolling } from "@/components/dashboard/live-context";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import {
  Bold,
  Check,
  CheckCircle2,
  Code2,
  Italic,
  Link2,
  List,
  ListOrdered,
  MoreHorizontal,
  Pencil,
  Quote,
  Redo2,
  RefreshCw,
  Sparkles,
  Target,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { apiGet, apiSend } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ErrorNote, LoadingNote, SuccessNote, useAction } from "@/components/ui/feedback";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { TopicPicker } from "@/components/dashboard/topic-picker";
import { cn } from "@/lib/utils";
import Link from "next/link";
import { WritingBadge, WritingScore } from "@/components/dashboard/writing-score";
import { ImprovePost, ImprovementTracker } from "@/components/dashboard/improve-post";
import { GeneratePostDialog } from "@/components/dashboard/generate-post";
import { CharCount, DeletePostDialog } from "@/components/dashboard/post-panel";
import { formatPostDate, isRevising, platformLabel, PostError, PostMeta, StatusBadge, useRefreshPosts, type PostStateFields } from "@/components/dashboard/post-status";
import { MAX_POST_LENGTH, postPlatforms } from "@/lib/content/post-state";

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

interface TopicRef {
  _id: string;
  title?: string;
  pillarKey?: string;
  keywords?: string[];
}

interface Draft extends PostStateFields {
  _id: string;
  title?: string;
  fullContent: string;
  hashtags: string[];
  status: string;
  editorialNotes?: string;
  qualityScores?: QualityScores;
  scoring?: { outdated?: boolean };
  sourceReferences?: Array<{ title: string; url: string; publisher: string }>;
  topicId?: TopicRef;
  createdAt?: string;
  updatedAt?: string;
}

type StudioTab = "drafts" | "approved" | "published" | "all";

const FAILED = ["fact_check_failed", "safety_failed", "quality_failed"];
const EDITABLE = ["pending_approval", "approved", ...FAILED];
const DRAFT_STATUSES = [
  "generating",
  "pending_review",
  "pending_approval",
  "revision_requested",
  "regenerating",
  ...FAILED,
];
const QUALITY_ROWS = [
  { key: "depth", label: "Depth", weight: 25 },
  { key: "factualAccuracy", label: "Factual accuracy", weight: 20 },
  { key: "originality", label: "Originality", weight: 20 },
  { key: "engagement", label: "Engagement", weight: 10 },
  { key: "clarity", label: "Clarity", weight: 10 },
  { key: "sourceQuality", label: "Source quality", weight: 10 },
  { key: "timeliness", label: "Timeliness", weight: 5 },
] as const;

function statusLabel(status: string) {
  if (status === "pending_approval") return "Pending";
  if (status === "manually_published") return "Published";
  return status.replaceAll("_", " ");
}

function tabFor(status: string): StudioTab {
  if (status === "approved") return "approved";
  if (status === "published" || status === "manually_published") return "published";
  if (DRAFT_STATUSES.includes(status) || status === "rejected") return "drafts";
  return "all";
}

function wordCount(text: string) {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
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

export default function StudioPage() {
  const { clientId } = useClient();
  const refreshStudio = useRefreshPosts(clientId);
  const query = useQuery({
    queryKey: ["drafts", clientId],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<{ items: Draft[] }>(withClientId("/api/content?limit=100", clientId)),
    refetchInterval: (current) =>
      fallbackPolling(current.state.data?.items.some((draft) => isRevising(draft.status)) ? 4000 : current.state.data?.items.some(
        (draft) => draft.scoring?.outdated || typeof draft.qualityScores?.writingScore !== "number",
      )
        ? 15000
        : false),
  });
  const publications = useQuery({
    queryKey: ["publications", clientId],
    enabled: Boolean(clientId),
    queryFn: () =>
      apiGet<{
        items: Array<{
          _id: string;
          draftId: string;
          platform: string;
          status: string;
          scheduledFor: string;
          error?: string;
          externalUrl?: string;
        }>;
      }>(withClientId("/api/publications", clientId)),
  });
  const pillars = useQuery({
    queryKey: ["pillars"],
    queryFn: () => apiGet<Array<{ key: string; name: string; enabled?: boolean }>>("/api/pillars"),
  });

  const [linkedId] = useState(() => (typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("post") ?? ""));
  const [tab, setTab] = useState<StudioTab>(linkedId ? "all" : "drafts");
  const [selectedId, setSelectedId] = useState(linkedId);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [deleting, setDeleting] = useState<Draft | null>(null);
  const [saveError, setSaveError] = useState("");
  const [improvingId, setImprovingId] = useState("");
  const drafts = useMemo(() => query.data?.items ?? [], [query.data?.items]);
  const counts = useMemo(
    () => ({
      drafts: drafts.filter((draft) => tabFor(draft.status) === "drafts").length,
      approved: drafts.filter((draft) => draft.status === "approved").length,
      published: drafts.filter((draft) => draft.status === "published" || draft.status === "manually_published").length,
      all: drafts.length,
    }),
    [drafts],
  );
  const visible = useMemo(() => drafts.filter((draft) => tab === "all" || tabFor(draft.status) === tab), [drafts, tab]);
  const selected = useMemo(
    () => visible.find((draft) => draft._id === selectedId) ?? visible[0],
    [selectedId, visible],
  );
  const action = useAction();
  const failed = selected ? FAILED.includes(selected.status) : false;
  const pendingApproval = selected?.status === "pending_approval";
  const ownPublications = (publications.data?.items ?? []).filter((item) => String(item.draftId) === selected?._id && item.status !== "cancelled");
  const unmarked = selected && ["approved", "published", "manually_published"].includes(selected.status)
    ? postPlatforms(selected).filter((platform) => !ownPublications.some((item) => item.platform === platform && ["published", "publishing", "needs_attention"].includes(item.status)))
    : [];
  const detail = useQuery({
    queryKey: ["draft", clientId, selected?._id],
    enabled: Boolean(clientId && selected?._id),
    queryFn: () =>
      apiGet<{
        versions: Array<{
          _id: string;
          revisionNumber: number;
          status: string;
          fullContent: string;
          qualityScores?: { writingScore?: number };
          scoring?: { outdated?: boolean };
        }>;
      }>(withClientId(`/api/content/${selected!._id}`, clientId)),
  });
  const [editor, setEditor] = useState<{ id: string; text: string } | null>(null);
  const text = editor && selected && editor.id === selected._id ? editor.text : (selected?.fullContent ?? "");
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const history = useRef<string[]>([]);
  const future = useRef<string[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pillarName = (pillars.data ?? []).find((pillar) => pillar.key === selected?.topicId?.pillarKey)?.name;
  const topicTags = [
    pillarName,
    ...(selected?.topicId?.keywords ?? []).slice(0, 2),
  ].filter(Boolean) as string[];

  useEffect(() => {
    if (!selected || !clientId || !EDITABLE.includes(selected.status)) return;
    if (text === selected.fullContent || text.trimEnd().length > MAX_POST_LENGTH) return;
    const timer = window.setTimeout(() => {
      setSaveState("saving");
      setSaveError("");
      void apiSend(withClientId(`/api/content/${selected._id}`, clientId), "PATCH", { fullContent: text })
        .then(async () => {
          setEditor((current) => (current?.text === text ? null : current));
          setSaveState("saved");
          if (selected.status === "approved") {
            setSelectedId(selected._id);
            if (tab === "approved") setTab("drafts");
          }
          await refreshStudio();
        })
        .catch((error: unknown) => {
          setSaveState("idle");
          setSaveError(error instanceof Error ? error.message : "Your edit could not be saved.");
        });
    }, 900);
    return () => window.clearTimeout(timer);
    // Refetch helpers are recreated each render; the draft id and text are the save triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, selected?._id, selected?.fullContent, selected?.status, text]);

  function selectDraft(id: string) {
    history.current = [];
    future.current = [];
    setSaveState("idle");
    setSaveError("");
    setSelectedId(id);
    const draft = drafts.find((item) => item._id === id);
    if (!draft) return;
    const nextTab = tabFor(draft.status);
    if (tab !== "all" && nextTab !== tab) setTab(nextTab === "all" ? "all" : nextTab);
  }

  function updateText(next: string) {
    if (!selected) return;
    history.current.push(text);
    future.current = [];
    setEditor({ id: selected._id, text: next });
  }

  function wrapSelection(before: string, after = before) {
    const field = textareaRef.current;
    if (!field || !selected) return;
    const start = field.selectionStart;
    const end = field.selectionEnd;
    const next = `${text.slice(0, start)}${before}${text.slice(start, end) || "text"}${after}${text.slice(end)}`;
    updateText(next);
  }

  function prefixLines(prefix: string) {
    const field = textareaRef.current;
    if (!field || !selected) return;
    const start = field.selectionStart;
    const end = field.selectionEnd;
    const block = text.slice(start, end) || "List item";
    const nextBlock = block
      .split("\n")
      .map((line) => (line.startsWith(prefix) ? line : `${prefix}${line}`))
      .join("\n");
    updateText(`${text.slice(0, start)}${nextBlock}${text.slice(end)}`);
  }

  function undo() {
    const previous = history.current.pop();
    if (previous == null || !selected) return;
    future.current.push(text);
    setEditor({ id: selected._id, text: previous });
  }

  function redo() {
    const next = future.current.pop();
    if (next == null || !selected) return;
    history.current.push(text);
    setEditor({ id: selected._id, text: next });
  }

  function decide(name: string, body: Record<string, unknown>, done: string) {
    if (!selected) return;
    void action.run(name, async () => {
      await apiSend(withClientId(`/api/content/${selected._id}/decision`, clientId), "POST", body);
      await refreshStudio();
      return done;
    });
  }

  function copy(value: string) {
    void action.run("copy", async () => {
      await navigator.clipboard.writeText(value);
      return "Copied.";
    });
  }

  const words = wordCount(text);
  const readMins = Math.max(1, Math.ceil(words / 200));
  const generatedAt = selected?.createdAt ? format(new Date(selected.createdAt), "d MMM yyyy, HH:mm") : null;
  const editable = Boolean(selected && EDITABLE.includes(selected.status));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#10284a] dark:text-white">Content Studio</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Write and edit one post per day, shared by LinkedIn and Facebook.
          </p>
        </div>
        <Button variant="outline" asChild>
          <Link href="/dashboard/scores">View all post scores</Link>
        </Button>
      </div>

      {improvingId ? (
        <ImprovementTracker
          key={improvingId}
          clientId={clientId}
          draftId={improvingId}
          onCompleted={(id) => {
            setTab("drafts");
            setSelectedId(id);
          }}
          onFinished={() => setImprovingId("")}
        />
      ) : null}
      <ErrorNote error={query.error ?? publications.error ?? action.error} />
      <SuccessNote message={action.message || notice} />

      <TopicPicker
        clientId={clientId}
        pillars={pillars.data ?? []}
        onDrafted={(draftIds) => {
          void refreshStudio();
          setTab("drafts");
          if (draftIds[0]) setSelectedId(draftIds[0]);
        }}
      />

      {query.isPending ? <LoadingNote label="Loading drafts…" /> : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["drafts", `Drafts (${counts.drafts})`, Target],
              ["approved", "Approved", CheckCircle2],
              ["published", "Published", Check],
              ["all", "All Content", List],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={cn(
                "inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-sm font-medium transition-colors",
                tab === key ? "bg-[#10284a] text-white" : "bg-white text-slate-600 ring-1 ring-[#e4ebf3] hover:bg-slate-50",
              )}
            >
              <Icon className="size-3.5" />
              {label}
            </button>
          ))}
        </div>
        <Button
          className="h-9 rounded-full bg-[#10284a] px-4 text-white hover:bg-[#0c1f3a]"
          disabled={!clientId || action.pending !== null}
          onClick={() => {
            setNotice("");
            setGenerateOpen(true);
          }}
        >
          <Sparkles className="size-4" />
          Generate post
        </Button>
      </div>

      {selected?.topicId?.title ? (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#e7eef6] bg-white px-4 py-3 shadow-xs dark:border-border dark:bg-card">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#10284a] dark:text-white">
            <Target className="size-4 text-[#2563eb]" />
            Topic
          </div>
          <div className="min-w-0 flex-1 text-sm font-medium">{selected.title || selected.topicId.title}</div>
          <div className="flex flex-wrap gap-1.5">
            {topicTags.map((tag) => (
              <span key={tag} className="rounded-full bg-[#eef4ff] px-2 py-0.5 text-[11px] font-medium text-[#1d4ed8]">
                {tag}
              </span>
            ))}
          </div>
          {generatedAt ? <div className="text-xs text-muted-foreground">Generated: {generatedAt}</div> : null}
        </div>
      ) : null}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @5xl/main:grid-cols-[260px_minmax(0,1fr)_280px]">
        <section className="rounded-2xl border border-[#e7eef6] bg-white p-3 shadow-xs dark:border-border dark:bg-card">
          <div className="mb-3 flex items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2 text-sm font-semibold">
              Posts
              <span className="rounded-full bg-[#eef4ff] px-2 py-0.5 text-[11px] text-[#1d4ed8]">{visible.length}</span>
            </div>
          </div>
          <div className="space-y-2">
            {visible.map((draft) => (
              <div
                key={draft._id}
                className={cn(
                  "rounded-xl border p-3 transition-colors",
                  selected?._id === draft._id ? "border-[#93c5fd] bg-[#f8fbff]" : "border-[#e7eef6] hover:bg-slate-50",
                )}
              >
                <div className="flex items-start gap-2">
                  <button type="button" className="flex min-w-0 flex-1 items-start gap-2 text-left" onClick={() => selectDraft(draft._id)}>
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-muted-foreground">{formatPostDate(draft.scheduledDate)}</div>
                      <div className="line-clamp-2 text-sm font-medium">{draft.title || draft.topicId?.title || "Untitled post"}</div>
                      <div className="mt-1 text-[11px] text-muted-foreground">
                        {(pillars.data ?? []).find((pillar) => pillar.key === draft.topicId?.pillarKey)?.name ?? ""}
                      </div>
                      <span className="mt-2 flex flex-wrap items-center gap-2">
                        <StatusBadge post={draft} compact />
                        <WritingBadge score={draft.qualityScores?.writingScore} outdated={draft.scoring?.outdated} />
                      </span>
                    </div>
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button type="button" className="rounded-md p-1 text-muted-foreground hover:bg-muted" aria-label="Draft actions">
                        <MoreHorizontal className="size-4" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => selectDraft(draft._id)}>Open</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => copy(draft.fullContent)}>Copy full post</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => copy((draft.hashtags ?? []).join(" "))}>Copy hashtags</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setDeleting(draft)}>Delete</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            ))}
            {query.isSuccess && visible.length === 0 ? (
              <p className="px-1 py-6 text-sm text-muted-foreground">No drafts in this view yet.</p>
            ) : null}
          </div>
        </section>

        <section className="rounded-2xl border border-[#e7eef6] bg-white shadow-xs dark:border-border dark:bg-card">
          {selected ? (
            <>
              <div className="border-b border-[#e7eef6] px-4 py-3">
                <PostMeta post={selected} />
              </div>
              {editable ? (
                <div className="flex flex-wrap items-center gap-1 border-b border-[#e7eef6] px-3 py-2 text-slate-500">
                  <button type="button" className="rounded-md px-2 py-1 text-xs hover:bg-muted" onClick={() => wrapSelection("**")}>
                    Paragraph
                  </button>
                  <button type="button" className="rounded-md p-1.5 hover:bg-muted" onClick={() => wrapSelection("**")} aria-label="Bold">
                    <Bold className="size-3.5" />
                  </button>
                  <button type="button" className="rounded-md p-1.5 hover:bg-muted" onClick={() => wrapSelection("*")} aria-label="Italic">
                    <Italic className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    className="rounded-md p-1.5 hover:bg-muted"
                    aria-label="Link"
                    onClick={() => {
                      const url = window.prompt("Link URL");
                      if (url) wrapSelection("", ` ${url}`);
                    }}
                  >
                    <Link2 className="size-3.5" />
                  </button>
                  <button type="button" className="rounded-md p-1.5 hover:bg-muted" onClick={() => prefixLines("• ")} aria-label="Bulleted list">
                    <List className="size-3.5" />
                  </button>
                  <button type="button" className="rounded-md p-1.5 hover:bg-muted" onClick={() => prefixLines("1. ")} aria-label="Numbered list">
                    <ListOrdered className="size-3.5" />
                  </button>
                  <button type="button" className="rounded-md p-1.5 hover:bg-muted" onClick={() => prefixLines("> ")} aria-label="Quote">
                    <Quote className="size-3.5" />
                  </button>
                  <button type="button" className="rounded-md p-1.5 hover:bg-muted" onClick={() => wrapSelection("`")} aria-label="Code">
                    <Code2 className="size-3.5" />
                  </button>
                  <button type="button" className="rounded-md p-1.5 hover:bg-muted" onClick={undo} aria-label="Undo">
                    <Undo2 className="size-3.5" />
                  </button>
                  <button type="button" className="rounded-md p-1.5 hover:bg-muted" onClick={redo} aria-label="Redo">
                    <Redo2 className="size-3.5" />
                  </button>
                </div>
              ) : null}
              <div className="px-4 py-4">
                <div className="mb-3 space-y-2 empty:hidden">
                  <ErrorNote error={saveError} />
                  <PostError error={selected.error} />
                  {isRevising(selected.status) ? <LoadingNote label="Writing a new version. The current text stays until the new one passes review." /> : null}
                </div>
                {ownPublications.map((publication) => (
                  <p key={publication._id} className="mb-3 text-sm text-muted-foreground">
                    {platformLabel(publication.platform)}: {publication.status.replaceAll("_", " ")}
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
                ))}
                {failed ? (
                  <p className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm">
                    This draft did not pass its checks, so it cannot be approved yet. {selected.editorialNotes}
                  </p>
                ) : null}
                {editable ? (
                  <textarea
                    ref={textareaRef}
                    aria-label="Post text"
                    value={text}
                    readOnly={improvingId === selected._id}
                    onChange={(event) => updateText(event.target.value)}
                    className="min-h-[340px] w-full resize-y bg-transparent text-sm leading-7 outline-none"
                  />
                ) : (
                  <pre className="min-h-[340px] whitespace-pre-wrap font-sans text-sm leading-7">{selected.fullContent}</pre>
                )}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>
                    {words} words · <CharCount text={text} /> · Est. read: {readMins} min
                  </span>
                  <span className="inline-flex items-center gap-1 text-emerald-600">
                    <Check className="size-3.5" />
                    {saveState === "saving" ? "Saving…" : saveState === "saved" ? "Auto-saved just now" : editable ? "Edits save automatically" : statusLabel(selected.status)}
                  </span>
                </div>
                {(detail.data?.versions.length ?? 0) > 1 ? (
                  <div className="mt-4 rounded-xl border border-[#e7eef6] p-3">
                    <div className="text-sm font-medium">Version history</div>
                    <ul className="mt-2 space-y-2 text-sm">
                      {detail.data?.versions.map((version) => (
                        <li key={version._id} className="rounded-lg bg-slate-50 p-2 dark:bg-muted">
                          <details>
                            <summary className="cursor-pointer">
                              Version {version.revisionNumber}{version._id === selected._id ? " (current)" : ""} · {statusLabel(version.status)} ·{" "}
                              <WritingBadge score={version.qualityScores?.writingScore} outdated={version.scoring?.outdated} />
                            </summary>
                            <p className="mt-2 whitespace-pre-wrap text-sm leading-6">{version.fullContent}</p>
                          </details>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            </>
          ) : (
            <div className="flex min-h-[340px] items-center justify-center p-8 text-sm text-muted-foreground">
              Choose a topic above or generate a post.
            </div>
          )}
        </section>

        <aside className="space-y-4 @5xl/main:sticky @5xl/main:top-4 @5xl/main:self-start">
          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 text-sm font-semibold">Content Quality</div>
            <QualityRing score={selected?.qualityScores?.total ?? null} />
            <ul className="mt-4 space-y-2">
              {QUALITY_ROWS.map((row) => {
                const raw = selected?.qualityScores?.[row.key];
                const earned = raw == null ? null : Math.round((raw / 100) * row.weight);
                return (
                  <li key={row.key} className="flex items-center gap-2 text-sm">
                    <CheckCircle2 className={cn("size-4", earned == null ? "text-slate-300" : "text-emerald-500")} />
                    <span className="flex-1">{row.label}</span>
                    <span className="tabular-nums text-muted-foreground">{earned == null ? "—" : earned}</span>
                  </li>
                );
              })}
            </ul>
            {selected ? (
              <WritingScore
                score={selected.qualityScores?.writingScore}
                grammarIssues={selected.qualityScores?.grammarIssues}
                outdated={selected.scoring?.outdated}
              />
            ) : null}
            {selected ? (
              <ImprovePost
                key={selected._id}
                clientId={clientId}
                draftId={selected._id}
                className="mt-3"
                disabled={text !== selected.fullContent || action.pending !== null}
                disabledReason={text !== selected.fullContent ? "Wait for your edits to save before improving this post." : undefined}
                onStarted={setImprovingId}
              />
            ) : null}
          </section>

          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 text-sm font-semibold">Research Sources ({selected?.sourceReferences?.length ?? 0})</div>
            <ul className="space-y-3">
              {(selected?.sourceReferences ?? []).map((source) => (
                <li key={`${source.url}-${source.title}`} className="flex items-start gap-2">
                  <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#eef4ff] text-[10px] font-semibold text-[#1d4ed8]">
                    {(source.publisher || "S").slice(0, 4).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{source.title}</div>
                    <a className="block truncate text-xs text-[#1d4ed8] hover:underline" href={source.url} target="_blank" rel="noreferrer">
                      {source.url}
                    </a>
                  </div>
                </li>
              ))}
              {selected && (selected.sourceReferences?.length ?? 0) === 0 ? (
                <li className="text-sm text-muted-foreground">No sources attached to this draft.</li>
              ) : null}
            </ul>
          </section>

          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 text-sm font-semibold">Actions</div>
            <div className="grid grid-cols-2 gap-2">
              <Button
                className="bg-emerald-500 text-white hover:bg-emerald-600"
                disabled={!pendingApproval || action.pending !== null}
                onClick={() => decide("approve", { decision: "approve" }, "Approved.")}
              >
                <Check className="size-4" />
                {action.pending === "approve" ? "Approving…" : "Approve"}
              </Button>
              <Button
                variant="outline"
                className="border-[#bfdbfe] bg-[#eff6ff] text-[#1d4ed8] hover:bg-[#dbeafe]"
                disabled={(!pendingApproval && !failed) || action.pending !== null}
                onClick={() => {
                  const notes = window.prompt("What should change?");
                  if (notes) decide("edit", { decision: "edit", notes }, "Revision queued.");
                }}
              >
                <Pencil className="size-4" />
                {action.pending === "edit" ? "Rewriting…" : "Request Edit"}
              </Button>
              <Button
                variant="outline"
                disabled={(!pendingApproval && !failed && selected?.status !== "rejected") || action.pending !== null}
                onClick={() => decide("regenerate", { decision: "regenerate" }, "Revision queued.")}
              >
                <RefreshCw className="size-4" />
                {action.pending === "regenerate" ? "Regenerating…" : "Regenerate"}
              </Button>
              <Button
                variant="outline"
                className="border-red-200 bg-red-50 text-red-600 hover:bg-red-100"
                disabled={(!pendingApproval && !failed) || action.pending !== null}
                onClick={() => decide("reject", { decision: "reject" }, "Rejected.")}
              >
                <X className="size-4" />
                Reject
              </Button>
            </div>
            {selected ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => copy(selected.fullContent)}>
                  Copy post
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => copy((selected.sourceReferences ?? []).map((item) => `${item.title}: ${item.url}`).join("\n"))}
                >
                  Copy sources
                </Button>
                {pendingApproval ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={action.pending !== null}
                    onClick={() =>
                      void action.run("signoff", async () => {
                        const link = await apiSend<{ url: string }>(
                          withClientId(`/api/content/${selected._id}/signoff`, clientId),
                          "POST",
                        );
                        await navigator.clipboard.writeText(link.url);
                        return "Sign-off link copied. It expires in 7 days.";
                      })
                    }
                  >
                    Copy sign-off link
                  </Button>
                ) : null}
                {unmarked.map((platform) => (
                  <Button
                    key={platform}
                    size="sm"
                    disabled={action.pending !== null}
                    onClick={() =>
                      decide(
                        "publish",
                        { decision: "publish", platform, publishedAt: new Date().toISOString() },
                        `Marked as published on ${platformLabel(platform)}.`,
                      )
                    }
                  >
                    Mark published on {platformLabel(platform)}
                  </Button>
                ))}
                {ownPublications.filter((publication) => publication.status === "needs_attention" || publication.status === "failed").map((publication) => (
                  <div key={publication._id} className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={action.pending !== null}
                      onClick={() =>
                        void action.run("posted", async () => {
                          await apiSend(withClientId("/api/publications", clientId), "POST", {
                            publicationId: publication._id,
                            outcome: "posted",
                          });
                          await refreshStudio();
                          return "Marked as posted.";
                        })
                      }
                    >
                      {platformLabel(publication.platform)}: it was posted
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={action.pending !== null}
                      onClick={() =>
                        void action.run("not-posted", async () => {
                          await apiSend(withClientId("/api/publications", clientId), "POST", {
                            publicationId: publication._id,
                            outcome: "not_posted",
                          });
                          await refreshStudio();
                          return "Marked as not posted.";
                        })
                      }
                    >
                      {platformLabel(publication.platform)}: it was not posted
                    </Button>
                  </div>
                ))}
                <Button size="sm" variant="destructive" disabled={action.pending !== null} onClick={() => setDeleting(selected)}>
                  <Trash2 />
                  Delete
                </Button>
              </div>
            ) : null}
          </section>
        </aside>
      </div>

      <GeneratePostDialog
        clientId={clientId}
        open={generateOpen}
        onOpenChange={setGenerateOpen}
        pillars={(pillars.data ?? []).filter((pillar) => pillar.enabled !== false)}
        onQueued={setNotice}
      />
      <DeletePostDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        date={deleting?.scheduledDate}
        pending={action.pending === "delete"}
        onConfirm={() => {
          if (!deleting) return;
          void action.run("delete", async () => {
            try {
              await apiSend(withClientId(`/api/content/${deleting._id}`, clientId), "DELETE");
            } finally {
              setDeleting(null);
            }
            setEditor(null);
            setSaveError("");
            await refreshStudio();
            return "Post deleted.";
          });
        }}
      />
    </div>
  );
}
