"use client";

import { fallbackPolling } from "@/components/dashboard/live-context";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
  Undo2,
  X,
} from "lucide-react";
import { apiGet, apiSend } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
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

interface QualityScores {
  factualAccuracy?: number;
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

interface Draft {
  _id: string;
  platform: "facebook" | "linkedin";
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
const LIMITS = { facebook: 63206, linkedin: 3000 };
const QUALITY_ROWS = [
  { key: "factualAccuracy", label: "Factual accuracy", weight: 25 },
  { key: "timeliness", label: "Relevance & timeliness", weight: 20 },
  { key: "engagement", label: "Engagement potential", weight: 20 },
  { key: "originality", label: "Originality", weight: 15 },
  { key: "clarity", label: "Clarity", weight: 10 },
  { key: "sourceQuality", label: "Source quality", weight: 10 },
] as const;

function statusLabel(status: string) {
  if (status === "pending_approval") return "Draft";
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

function PlatformMark({ platform, className }: { platform: "facebook" | "linkedin"; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex size-8 items-center justify-center rounded-lg text-xs font-bold text-white",
        platform === "linkedin" ? "bg-[#0a66c2]" : "bg-[#1877f2]",
        className,
      )}
    >
      {platform === "linkedin" ? "in" : "f"}
    </span>
  );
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
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["drafts", clientId],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<{ items: Draft[] }>(withClientId("/api/content?limit=100", clientId)),
    refetchInterval: (current) =>
      fallbackPolling(current.state.data?.items.some(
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
          status: string;
          scheduledFor: string;
          error?: string;
          externalUrl?: string;
        }>;
      }>(withClientId("/api/publications", clientId)),
  });
  const pillars = useQuery({
    queryKey: ["pillars"],
    queryFn: () => apiGet<Array<{ key: string; name: string }>>("/api/pillars"),
  });

  const [tab, setTab] = useState<StudioTab>("drafts");
  const [platformFilter, setPlatformFilter] = useState<"all" | "facebook" | "linkedin">("all");
  const [selectedId, setSelectedId] = useState("");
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
  const visible = useMemo(
    () =>
      drafts.filter((draft) => {
        if (platformFilter !== "all" && draft.platform !== platformFilter) return false;
        if (tab === "all") return true;
        return tabFor(draft.status) === tab;
      }),
    [drafts, platformFilter, tab],
  );
  const selected = useMemo(
    () => visible.find((draft) => draft._id === selectedId) ?? visible[0],
    [selectedId, visible],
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
    if (text === selected.fullContent) return;
    const timer = window.setTimeout(() => {
      setSaveState("saving");
      void apiSend(withClientId(`/api/content/${selected._id}`, clientId), "PATCH", { fullContent: text })
        .then(async () => {
          setEditor(null);
          setSaveState("saved");
          await query.refetch();
          await publications.refetch();
          await detail.refetch();
        })
        .catch(() => setSaveState("idle"));
    }, 900);
    return () => window.clearTimeout(timer);
    // Refetch helpers are recreated each render; the draft id and text are the save triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, selected?._id, selected?.fullContent, selected?.status, text]);

  function selectDraft(id: string) {
    history.current = [];
    future.current = [];
    setSaveState("idle");
    setSelectedId(id);
    const draft = drafts.find((item) => item._id === id);
    if (!draft) return;
    if (platformFilter !== "all" && draft.platform !== platformFilter) setPlatformFilter("all");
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

  async function refreshStudio() {
    await query.refetch();
    await publications.refetch();
    await detail.refetch();
    await queryClient.invalidateQueries({ queryKey: ["approvals-count", clientId] });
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
            Turn a topic into posts, then review, edit, and approve them.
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
      <SuccessNote message={action.message} />

      <TopicPicker
        clientId={clientId}
        pillars={pillars.data ?? []}
        onDrafted={(draftIds) => {
          void refreshStudio();
          setTab("drafts");
          setPlatformFilter("all");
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
          onClick={() =>
            void action.run("generate", async () => {
              await apiSend(withClientId("/api/jobs", clientId), "POST");
              await query.refetch();
              return "Generation queued. New drafts appear here when the workflow finishes.";
            })
          }
        >
          <Sparkles className="size-4" />
          {action.pending === "generate" ? "Queuing…" : "Generate New Content"}
        </Button>
      </div>

      {selected?.topicId?.title ? (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#e7eef6] bg-white px-4 py-3 shadow-xs dark:border-border dark:bg-card">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#10284a] dark:text-white">
            <Target className="size-4 text-[#2563eb]" />
            Today&apos;s Topic
          </div>
          <div className="min-w-0 flex-1 text-sm font-medium">{selected.topicId.title}</div>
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
              Drafts
              <span className="rounded-full bg-[#eef4ff] px-2 py-0.5 text-[11px] text-[#1d4ed8]">{visible.length}</span>
            </div>
            <NativeSelect
              size="sm"
              aria-label="Platform filter"
              value={platformFilter}
              onChange={(event) => setPlatformFilter(event.target.value as typeof platformFilter)}
            >
              <option value="all">All Platforms</option>
              <option value="linkedin">LinkedIn</option>
              <option value="facebook">Facebook</option>
            </NativeSelect>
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
                    <PlatformMark platform={draft.platform} />
                    <div className="min-w-0">
                      <div className="line-clamp-2 text-sm font-medium">{draft.topicId?.title ?? "Untitled draft"}</div>
                      <div className="mt-1 text-[11px] text-muted-foreground">
                        {(pillars.data ?? []).find((pillar) => pillar.key === draft.topicId?.pillarKey)?.name ?? draft.platform}
                      </div>
                      <span className="mt-2 flex flex-wrap items-center gap-2">
                        <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium capitalize text-slate-600">
                          {statusLabel(draft.status)}
                        </span>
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
              <div className="flex flex-wrap gap-2 border-b border-[#e7eef6] px-4 pt-3">
                {[selected, counterpart].filter(Boolean).map((draft) => (
                  <button
                    key={draft!._id}
                    type="button"
                    onClick={() => selectDraft(draft!._id)}
                    className={cn(
                      "inline-flex items-center gap-2 border-b-2 px-2 pb-2 text-sm font-medium",
                      selected._id === draft!._id ? "border-[#2563eb] text-[#10284a]" : "border-transparent text-muted-foreground",
                    )}
                  >
                    <PlatformMark platform={draft!.platform} className="size-5 rounded-md text-[10px]" />
                    {draft!.platform === "linkedin" ? "LinkedIn post" : "Facebook post"}
                  </button>
                ))}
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
                {publication ? (
                  <p className="mb-3 text-sm text-muted-foreground">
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
                ) : null}
                {failed ? (
                  <p className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm">
                    This draft did not pass its checks, so it cannot be approved yet. {selected.editorialNotes}
                  </p>
                ) : null}
                {editable ? (
                  <textarea
                    ref={textareaRef}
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
                    {words} words · {text.length} / {LIMITS[selected.platform]} · Est. read: {readMins} min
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
                        <li key={version._id} className="rounded-lg bg-slate-50 p-2">
                          Revision {version.revisionNumber} · {statusLabel(version.status)} ·{" "}
                          <WritingBadge score={version.qualityScores?.writingScore} outdated={version.scoring?.outdated} />
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            </>
          ) : (
            <div className="flex min-h-[340px] items-center justify-center p-8 text-sm text-muted-foreground">
              Choose a topic above to write your first posts.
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
                <li key={source.url} className="flex items-start gap-2">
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
                disabled={(!pendingApproval && !failed) || action.pending !== null}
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
                {selected.status === "approved" && publication?.status !== "publishing" ? (
                  <Button
                    size="sm"
                    disabled={action.pending !== null}
                    onClick={() =>
                      decide(
                        "publish",
                        { decision: "publish", platform: selected.platform, publishedAt: new Date().toISOString() },
                        "Marked as published.",
                      )
                    }
                  >
                    Mark published
                  </Button>
                ) : null}
                {publication && (publication.status === "needs_attention" || publication.status === "failed") ? (
                  <>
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
                      It was posted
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
                      It was not posted
                    </Button>
                  </>
                ) : null}
              </div>
            ) : null}
          </section>
        </aside>
      </div>
    </div>
  );
}
