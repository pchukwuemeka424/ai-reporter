"use client";

import { FormEvent, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import {
  BookOpen,
  CheckCircle2,
  Database,
  Eye,
  FileText,
  Filter,
  Globe,
  LayoutGrid,
  Layers3,
  Link2,
  List,
  MoreHorizontal,
  Search,
  Settings2,
  Shield,
  Upload,
  Zap,
} from "lucide-react";
import { apiGet, apiSend } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorNote, LoadingNote, SuccessNote, useAction } from "@/components/ui/feedback";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";

type KnowledgeTab = "all" | "uploads" | "web" | "policies" | "rag";
type SortKey = "latest" | "oldest" | "title";
type ViewMode = "list" | "grid";

interface KnowledgeItem {
  id: string;
  title: string;
  publisher: string;
  sourceUrl?: string;
  description: string;
  documentType: string;
  typeLabel: string;
  category: string;
  pillarKey: string;
  pillarName: string;
  indexingStatus: string;
  indexingError?: string;
  chunkCount: number;
  byteSize: number;
  originalFilename?: string;
  origin: "upload" | "web";
  policy: boolean;
  createdAt: string;
}

interface KnowledgePayload {
  documents: KnowledgeItem[];
  pillars: Array<{ key: string; name: string; count: number }>;
  types: Array<{ key: string; label: string; count: number }>;
  stats: {
    totalDocuments: number;
    documentsThisWeek: number;
    indexedCount: number;
    indexedPercent: number;
    knowledgeSizeBytes: number;
    ragQueries: number;
    ragQueriesThisWeek: number;
    contentCategories: number;
  };
  tabs: { all: number; uploads: number; web: number; policies: number };
  rag: {
    chunkSize: number;
    chunkOverlap: number;
    topK: number;
    embeddingModel: string;
    indexedDocuments: number;
    chunks: number;
  };
}

interface DocumentDetail {
  document: {
    id: string;
    title: string;
    publisher: string;
    sourceUrl?: string;
    documentType: string;
    indexingStatus: string;
    indexingError?: string;
    chunkCount: number;
    originalFilename?: string;
    byteSize?: number;
  };
  chunks: Array<{ index: number; text: string }>;
}

const PAGE_SIZE = 8;
const PILLAR_TONES = [
  { bg: "bg-[#e9f9ef]", text: "text-[#15803d]" },
  { bg: "bg-[#e8f1ff]", text: "text-[#1d4ed8]" },
  { bg: "bg-[#f3eefe]", text: "text-[#6d28d9]" },
  { bg: "bg-[#fff4e8]", text: "text-[#c2410c]" },
  { bg: "bg-[#fdecec]", text: "text-[#b91c1c]" },
  { bg: "bg-[#fce7f3]", text: "text-[#be185d]" },
  { bg: "bg-[#e0f7f5]", text: "text-[#0f766e]" },
];

const SHORT_PILLARS: Record<string, string> = {
  "ai-attacker-tradecraft": "Attacker AI",
  "uncensored-ai-phishing": "Phishing",
  "deepfake-image-ai": "Deepfake",
  "business-ai-risk": "Business",
  "schools-and-children": "Schools",
  "ai-agents-everyday": "AI Agents",
  "vibe-coding-security": "Vibe Coding",
};

function formatBytes(bytes: number) {
  if (!bytes) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function formatSizeStat(bytes: number) {
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes >= 10 * 1024 ? 0 : 1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function pillarTone(key: string, pillars: Array<{ key: string }>) {
  const index = Math.max(0, pillars.findIndex((pillar) => pillar.key === key));
  return PILLAR_TONES[index % PILLAR_TONES.length];
}

function TypeMark({ type }: { type: string }) {
  const tone =
    type === "pdf"
      ? "bg-[#fdecec] text-[#dc2626]"
      : type === "docx"
        ? "bg-[#e8f1ff] text-[#2563eb]"
        : type === "markdown"
          ? "bg-[#e9f9ef] text-[#16a34a]"
          : type === "web"
            ? "bg-[#e7f8fb] text-[#0891b2]"
            : "bg-[#f3eefe] text-[#7c3aed]";
  const Icon = type === "web" ? Globe : type === "markdown" ? BookOpen : FileText;
  return (
    <span className={cn("mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg", tone)}>
      <Icon className="size-4" />
    </span>
  );
}

function StatusMark({ status }: { status: string }) {
  if (status === "indexed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
        <CheckCircle2 className="size-3" />
        Indexed
      </span>
    );
  }
  if (status === "failed") {
    return <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700">Failed</span>;
  }
  return <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">Processing</span>;
}

export default function KnowledgePage() {
  const { clientId } = useClient();
  const hydrated = useHydrated();
  const action = useAction();
  const [tab, setTab] = useState<KnowledgeTab>("all");
  const [queryText, setQueryText] = useState("");
  const [pillarKeys, setPillarKeys] = useState<string[]>([]);
  const [typeKeys, setTypeKeys] = useState<string[]>([]);
  const [sort, setSort] = useState<SortKey>("latest");
  const [view, setView] = useState<ViewMode>("list");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [ingestOpen, setIngestOpen] = useState(false);
  const [viewId, setViewId] = useState<string | null>(null);
  const [uploadForm, setUploadForm] = useState({ title: "", sourceUrl: "", category: "" });
  const [ingestForm, setIngestForm] = useState({ url: "", title: "", category: "" });
  const [ragForm, setRagForm] = useState({ chunkSize: 900, chunkOverlap: 150, topK: 6 });

  const query = useQuery({
    queryKey: ["knowledge", clientId],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<KnowledgePayload>(withClientId("/api/knowledge", clientId)),
  });
  const detail = useQuery({
    queryKey: ["knowledge-document", clientId, viewId],
    enabled: Boolean(clientId && viewId),
    queryFn: () => apiGet<DocumentDetail>(withClientId(`/api/knowledge?id=${viewId}`, clientId)),
  });

  const stats = query.data?.stats;
  const pillars = query.data?.pillars ?? [];
  const rag = query.data?.rag;
  const needle = queryText.trim().toLowerCase();

  const filtered = useMemo(() => {
    const documents = query.data?.documents ?? [];
    const next = documents.filter((item) => {
      if (tab === "uploads" && item.origin !== "upload") return false;
      if (tab === "web" && item.origin !== "web") return false;
      if (tab === "policies" && !item.policy) return false;
      if (pillarKeys.length && !pillarKeys.includes(item.pillarKey)) return false;
      if (typeKeys.length && !typeKeys.includes(item.documentType)) return false;
      if (!needle) return true;
      return `${item.title} ${item.description} ${item.publisher} ${item.pillarName} ${item.typeLabel}`.toLowerCase().includes(needle);
    });
    next.sort((a, b) => {
      if (sort === "title") return a.title.localeCompare(b.title);
      const delta = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      return sort === "oldest" ? delta : -delta;
    });
    return next;
  }, [needle, pillarKeys, query.data?.documents, sort, tab, typeKeys]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const typeOptions = query.data?.types.length
    ? query.data.types
    : [
        { key: "pdf", label: "PDF", count: 0 },
        { key: "docx", label: "DOCX", count: 0 },
        { key: "markdown", label: "MD", count: 0 },
        { key: "web", label: "Web", count: 0 },
        { key: "txt", label: "Text", count: 0 },
      ];

  function toggleValue(list: string[], value: string, setter: (next: string[]) => void) {
    setter(list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
    setPage(1);
  }

  function onUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get("file");
    void action.run("upload", async () => {
      const form = new FormData();
      form.set("title", uploadForm.title);
      form.set("sourceUrl", uploadForm.sourceUrl);
      form.set("category", uploadForm.category || pillars[0]?.key || "reference");
      if (file instanceof File) form.set("file", file);
      const result = await apiSend<{ duplicate?: boolean }>(withClientId("/api/knowledge", clientId), "POST", form);
      setUploadOpen(false);
      setUploadForm({ title: "", sourceUrl: "", category: "" });
      await query.refetch();
      return result.duplicate ? "That document is already in the knowledge base." : "Document indexed.";
    });
  }

  function onIngest(event: FormEvent) {
    event.preventDefault();
    void action.run("ingest", async () => {
      const result = await apiSend<{ duplicate?: boolean }>(withClientId("/api/knowledge", clientId), "POST", {
        action: "ingest-url",
        url: ingestForm.url,
        title: ingestForm.title || undefined,
        category: ingestForm.category || pillars[0]?.key || "reference",
      });
      setIngestOpen(false);
      setIngestForm({ url: "", title: "", category: "" });
      await query.refetch();
      return result.duplicate ? "That page is already in the knowledge base." : "Page ingested and indexed.";
    });
  }

  function removeDocument(id: string) {
    void action.run("delete", async () => {
      await apiSend(withClientId(`/api/knowledge?id=${id}`, clientId), "DELETE");
      setSelected((current) => current.filter((item) => item !== id));
      if (viewId === id) setViewId(null);
      await query.refetch();
      return "Document removed.";
    });
  }

  function saveRag(event: FormEvent) {
    event.preventDefault();
    void action.run("rag", async () => {
      await apiSend(withClientId("/api/knowledge", clientId), "PATCH", { rag: ragForm });
      await query.refetch();
      return "RAG settings saved.";
    });
  }

  const tabs: Array<{ key: KnowledgeTab; label: string; icon: typeof FileText; count?: number }> = [
    { key: "all", label: "All Documents", icon: FileText, count: query.data?.tabs.all },
    { key: "uploads", label: "My Uploads", icon: Upload, count: query.data?.tabs.uploads },
    { key: "web", label: "Web Sources", icon: Globe, count: query.data?.tabs.web },
    { key: "policies", label: "Policies & Guides", icon: Shield, count: query.data?.tabs.policies },
    { key: "rag", label: "RAG Settings", icon: Settings2 },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#10284a] dark:text-white">Knowledge Base</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage your research documents, security guides, policies, and indexed knowledge for AI-powered content generation.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="h-9 rounded-full px-4" disabled={!clientId} onClick={() => setUploadOpen(true)}>
            <Upload className="size-4" />
            Upload Document
          </Button>
          <Button className="h-9 rounded-full bg-[#10284a] px-4 text-white hover:bg-[#0c1f3a]" disabled={!clientId} onClick={() => setIngestOpen(true)}>
            <Link2 className="size-4" />
            Ingest from URL
          </Button>
        </div>
      </div>

      <ErrorNote error={query.error ?? action.error} />
      <SuccessNote message={action.message} />
      {clientId && query.isPending ? <LoadingNote label="Loading knowledge base…" /> : null}

      <div className="grid gap-3 sm:grid-cols-2 @3xl/main:grid-cols-5">
        {[
          { label: "Total Documents", value: stats?.totalDocuments ?? "—", hint: stats ? `↑ ${stats.documentsThisWeek} this week` : "Library", icon: FileText, tone: "bg-[#e8f1ff] text-[#2563eb]" },
          { label: "Indexed & Searchable", value: stats?.indexedCount ?? "—", hint: stats ? `${stats.indexedPercent}% of documents` : "Indexed", icon: Layers3, tone: "bg-[#f3eefe] text-[#7c3aed]" },
          { label: "Knowledge Size", value: stats ? formatSizeStat(stats.knowledgeSizeBytes) : "—", hint: "Across all sources", icon: Database, tone: "bg-[#e9f9ef] text-[#16a34a]" },
          { label: "RAG Queries", value: stats?.ragQueries ?? "—", hint: stats ? `↑ ${stats.ragQueriesThisWeek} this week` : "Retrievals", icon: Zap, tone: "bg-[#fff4e8] text-[#ea580c]" },
          { label: "Content Categories", value: stats?.contentCategories ?? "—", hint: "Active categories", icon: BookOpen, tone: "bg-[#e8f1ff] text-[#2563eb]" },
        ].map((card) => (
          <div key={card.label} className="flex items-center gap-3 rounded-2xl border border-[#e7eef6] bg-white px-3 py-3 shadow-xs dark:border-border dark:bg-card">
            <div className={cn("flex size-10 items-center justify-center rounded-xl", card.tone)}>
              <card.icon className="size-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs text-muted-foreground">{card.label}</div>
              <div className="text-2xl leading-none font-semibold tabular-nums text-[#10284a] dark:text-white">{card.value}</div>
              <div className="mt-1 text-[11px] text-emerald-600">{card.hint}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        {tabs.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => {
              setTab(item.key);
              setPage(1);
              if (item.key === "rag" && rag) setRagForm({ chunkSize: rag.chunkSize, chunkOverlap: rag.chunkOverlap, topK: rag.topK });
            }}
            className={cn(
              "inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-sm font-medium",
              tab === item.key ? "bg-[#10284a] text-white" : "bg-white text-slate-600 ring-1 ring-[#e4ebf3] hover:bg-slate-50",
            )}
          >
            <item.icon className="size-3.5" />
            {item.label}
            {item.count != null ? ` (${item.count})` : ""}
          </button>
        ))}
      </div>

      {tab === "rag" ? (
        <section className="rounded-2xl border border-[#e7eef6] bg-white p-5 shadow-xs dark:border-border dark:bg-card">
          <div className="mb-4">
            <div className="text-sm font-semibold text-[#10284a] dark:text-white">Retrieval settings</div>
            <p className="mt-1 text-sm text-muted-foreground">
              These values control how documents are chunked and how many passages are retrieved for content generation.
            </p>
          </div>
          <div className="mb-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-[#f4f7fb] px-3 py-3">
              <div className="text-xs text-muted-foreground">Embedding model</div>
              <div className="mt-1 text-sm font-medium">{rag?.embeddingModel ?? "—"}</div>
            </div>
            <div className="rounded-xl bg-[#f4f7fb] px-3 py-3">
              <div className="text-xs text-muted-foreground">Indexed documents</div>
              <div className="mt-1 text-sm font-medium">{rag?.indexedDocuments ?? "—"}</div>
            </div>
            <div className="rounded-xl bg-[#f4f7fb] px-3 py-3">
              <div className="text-xs text-muted-foreground">Searchable chunks</div>
              <div className="mt-1 text-sm font-medium">{rag?.chunks ?? "—"}</div>
            </div>
          </div>
          <form className="grid gap-3 sm:grid-cols-3" onSubmit={saveRag}>
            <div className="grid gap-2">
              <Label htmlFor="chunk-size">Chunk size</Label>
              <Input
                id="chunk-size"
                type="number"
                min={200}
                max={4000}
                value={ragForm.chunkSize}
                onChange={(event) => setRagForm((current) => ({ ...current, chunkSize: Number(event.target.value) }))}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="chunk-overlap">Chunk overlap</Label>
              <Input
                id="chunk-overlap"
                type="number"
                min={0}
                max={1000}
                value={ragForm.chunkOverlap}
                onChange={(event) => setRagForm((current) => ({ ...current, chunkOverlap: Number(event.target.value) }))}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="top-k">Top K passages</Label>
              <Input
                id="top-k"
                type="number"
                min={1}
                max={20}
                value={ragForm.topK}
                onChange={(event) => setRagForm((current) => ({ ...current, topK: Number(event.target.value) }))}
              />
            </div>
            <div className="sm:col-span-3">
              <Button type="submit" className="h-9 rounded-full bg-[#10284a] px-4 text-white hover:bg-[#0c1f3a]" disabled={action.pending !== null}>
                {action.pending === "rag" ? "Saving…" : "Save RAG settings"}
              </Button>
            </div>
          </form>
        </section>
      ) : (
        <div className="grid gap-4 @4xl/main:grid-cols-[240px_minmax(0,1fr)]">
          <aside className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#10284a] dark:text-white">
              <Filter className="size-4" />
              Filter Documents
            </div>
            <label className="relative mb-4 block">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={queryText}
                onChange={(event) => {
                  setQueryText(event.target.value);
                  setPage(1);
                }}
                placeholder="Search by title or keyword…"
                className="h-9 rounded-full bg-white pl-9"
              />
            </label>
            <div className="mb-4">
              <div className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">Content Pillar</div>
              <label className="mb-1.5 flex items-center gap-2 text-sm">
                <Checkbox
                  checked={pillarKeys.length === 0}
                  onCheckedChange={() => {
                    setPillarKeys([]);
                    setPage(1);
                  }}
                />
                All Pillars
              </label>
              {pillars.map((pillar) => (
                <label key={pillar.key} className="mb-1.5 flex items-center gap-2 text-sm">
                  <Checkbox checked={pillarKeys.includes(pillar.key)} onCheckedChange={() => toggleValue(pillarKeys, pillar.key, setPillarKeys)} />
                  <span className="min-w-0 flex-1 leading-4">{pillar.name}</span>
                  <span className="text-xs text-muted-foreground">({pillar.count})</span>
                </label>
              ))}
            </div>
            <div>
              <div className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">Document Type</div>
              <label className="mb-1.5 flex items-center gap-2 text-sm">
                <Checkbox
                  checked={typeKeys.length === 0}
                  onCheckedChange={() => {
                    setTypeKeys([]);
                    setPage(1);
                  }}
                />
                All Types
              </label>
              {typeOptions.map((type) => (
                <label key={type.key} className="mb-1.5 flex items-center gap-2 text-sm">
                  <Checkbox checked={typeKeys.includes(type.key)} onCheckedChange={() => toggleValue(typeKeys, type.key, setTypeKeys)} />
                  <span className="min-w-0 flex-1">{type.label}</span>
                  <span className="text-xs text-muted-foreground">({type.count})</span>
                </label>
              ))}
            </div>
          </aside>

          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-[#10284a] dark:text-white">Documents</div>
                <div className="text-xs text-muted-foreground">
                  {filtered.length} document{filtered.length === 1 ? "" : "s"}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <NativeSelect
                  value={sort}
                  onChange={(event) => setSort(event.target.value as SortKey)}
                  className="h-9 rounded-full"
                  aria-label="Sort documents"
                >
                  <option value="latest">Sort: Latest Added</option>
                  <option value="oldest">Sort: Oldest Added</option>
                  <option value="title">Sort: Title</option>
                </NativeSelect>
                <div className="flex rounded-full bg-[#f4f7fb] p-0.5">
                  <button type="button" className={cn("rounded-full p-1.5", view === "grid" && "bg-white shadow-xs")} onClick={() => setView("grid")} aria-label="Grid view">
                    <LayoutGrid className="size-4" />
                  </button>
                  <button type="button" className={cn("rounded-full p-1.5", view === "list" && "bg-[#10284a] text-white")} onClick={() => setView("list")} aria-label="List view">
                    <List className="size-4" />
                  </button>
                </div>
              </div>
            </div>

            {view === "list" ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8">
                      <Checkbox
                        checked={visible.length > 0 && visible.every((item) => selected.includes(item.id))}
                        onCheckedChange={(checked) =>
                          setSelected(checked ? [...new Set([...selected, ...visible.map((item) => item.id)])] : selected.filter((id) => !visible.some((item) => item.id === id)))
                        }
                        aria-label="Select visible documents"
                      />
                    </TableHead>
                    <TableHead>Title</TableHead>
                    <TableHead>Pillar</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Size</TableHead>
                    <TableHead>Indexed</TableHead>
                    <TableHead>Added</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visible.map((item) => {
                    const tone = pillarTone(item.pillarKey, pillars);
                    return (
                      <TableRow key={item.id}>
                        <TableCell>
                          <Checkbox
                            checked={selected.includes(item.id)}
                            onCheckedChange={() => toggleValue(selected, item.id, setSelected)}
                            aria-label={`Select ${item.title}`}
                          />
                        </TableCell>
                        <TableCell className="max-w-[280px] whitespace-normal">
                          <div className="flex items-start gap-2">
                            <TypeMark type={item.documentType} />
                            <div className="min-w-0">
                              <button type="button" className="text-left text-sm font-medium text-[#10284a] hover:underline dark:text-white" onClick={() => setViewId(item.id)}>
                                {item.title}
                              </button>
                              <div className="line-clamp-1 text-xs text-muted-foreground">{item.description}</div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", tone.bg, tone.text)}>
                            {SHORT_PILLARS[item.pillarKey] ?? item.pillarName}
                          </span>
                        </TableCell>
                        <TableCell>{item.typeLabel}</TableCell>
                        <TableCell>{formatBytes(item.byteSize)}</TableCell>
                        <TableCell>
                          <StatusMark status={item.indexingStatus} />
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {hydrated ? format(new Date(item.createdAt), "d MMM yyyy") : ""}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button variant="ghost" size="icon" className="size-8" onClick={() => setViewId(item.id)} aria-label={`View ${item.title}`}>
                              <Eye className="size-4" />
                            </Button>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${item.title}`}>
                                  <MoreHorizontal className="size-4" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem onClick={() => setViewId(item.id)}>View document</DropdownMenuItem>
                                {item.sourceUrl ? (
                                  <DropdownMenuItem onClick={() => window.open(item.sourceUrl, "_blank", "noopener,noreferrer")}>Open source</DropdownMenuItem>
                                ) : null}
                                <DropdownMenuItem variant="destructive" onClick={() => removeDocument(item.id)}>
                                  Remove
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {visible.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setViewId(item.id)}
                    className="rounded-xl border border-[#e7eef6] p-3 text-left hover:bg-slate-50"
                  >
                    <div className="flex items-start gap-2">
                      <TypeMark type={item.documentType} />
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#10284a] dark:text-white">{item.title}</div>
                        <div className="line-clamp-2 text-xs text-muted-foreground">{item.description}</div>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {query.isSuccess && filtered.length === 0 ? (
              <div className="px-2 py-10 text-center text-sm text-muted-foreground">
                No documents match this view yet. Upload a file or ingest a public URL to start the knowledge base.
              </div>
            ) : null}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <div>
                {filtered.length
                  ? `Showing ${(currentPage - 1) * PAGE_SIZE + 1}–${Math.min(currentPage * PAGE_SIZE, filtered.length)} of ${filtered.length} documents`
                  : "Showing 0 documents"}
              </div>
              <div className="flex items-center gap-1">
                <Button variant="outline" size="sm" className="h-8 rounded-full" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>
                  Prev
                </Button>
                {Array.from({ length: pageCount }, (_, index) => index + 1)
                  .slice(Math.max(0, currentPage - 2), Math.max(0, currentPage - 2) + 4)
                  .map((number) => (
                    <Button
                      key={number}
                      variant={number === currentPage ? "default" : "outline"}
                      size="sm"
                      className={cn("h-8 min-w-8 rounded-full", number === currentPage && "bg-[#10284a] text-white hover:bg-[#0c1f3a]")}
                      onClick={() => setPage(number)}
                    >
                      {number}
                    </Button>
                  ))}
                <Button variant="outline" size="sm" className="h-8 rounded-full" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>
                  Next
                </Button>
              </div>
            </div>
          </section>
        </div>
      )}

      <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={onUpload} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Upload Document</DialogTitle>
              <DialogDescription>PDF, Word, Markdown, or text files are indexed for retrieval.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor="upload-title">Title</Label>
              <Input id="upload-title" value={uploadForm.title} onChange={(event) => setUploadForm((current) => ({ ...current, title: event.target.value }))} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="upload-pillar">Content pillar</Label>
              <NativeSelect
                id="upload-pillar"
                value={uploadForm.category}
                onChange={(event) => setUploadForm((current) => ({ ...current, category: event.target.value }))}
              >
                <option value="">Choose a pillar</option>
                {pillars.map((pillar) => (
                  <option key={pillar.key} value={pillar.key}>
                    {pillar.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="upload-url">Public source URL</Label>
              <Input
                id="upload-url"
                type="url"
                value={uploadForm.sourceUrl}
                onChange={(event) => setUploadForm((current) => ({ ...current, sourceUrl: event.target.value }))}
                placeholder="Needed to cite this document"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="upload-file">File</Label>
              <Input id="upload-file" name="file" type="file" accept=".pdf,.docx,.txt,.md,.markdown" required />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setUploadOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={action.pending !== null}>
                {action.pending === "upload" ? "Indexing…" : "Index document"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={ingestOpen} onOpenChange={setIngestOpen}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={onIngest} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Ingest from URL</DialogTitle>
              <DialogDescription>Fetch a public page and index it as a web source.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor="ingest-url">URL</Label>
              <Input
                id="ingest-url"
                type="url"
                required
                value={ingestForm.url}
                onChange={(event) => setIngestForm((current) => ({ ...current, url: event.target.value }))}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="ingest-title">Title</Label>
              <Input id="ingest-title" value={ingestForm.title} onChange={(event) => setIngestForm((current) => ({ ...current, title: event.target.value }))} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="ingest-pillar">Content pillar</Label>
              <NativeSelect
                id="ingest-pillar"
                value={ingestForm.category}
                onChange={(event) => setIngestForm((current) => ({ ...current, category: event.target.value }))}
              >
                <option value="">Choose a pillar</option>
                {pillars.map((pillar) => (
                  <option key={pillar.key} value={pillar.key}>
                    {pillar.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setIngestOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={action.pending !== null}>
                {action.pending === "ingest" ? "Ingesting…" : "Ingest page"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(viewId)} onOpenChange={(open) => !open && setViewId(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{detail.data?.document.title ?? "Document"}</DialogTitle>
            <DialogDescription>
              {detail.data
                ? `${detail.data.document.publisher} · ${detail.data.document.chunkCount} chunks · ${detail.data.document.indexingStatus}`
                : "Loading document…"}
            </DialogDescription>
          </DialogHeader>
          {detail.data?.document.indexingError ? <ErrorNote error={new Error(detail.data.document.indexingError)} /> : null}
          {detail.data?.document.sourceUrl ? (
            <a href={detail.data.document.sourceUrl} target="_blank" rel="noreferrer" className="text-sm text-[#1d4ed8] hover:underline">
              {detail.data.document.sourceUrl}
            </a>
          ) : null}
          <div className="max-h-72 space-y-2 overflow-y-auto text-sm text-muted-foreground">
            {(detail.data?.chunks ?? []).map((chunk) => (
              <p key={chunk.index}>{chunk.text}</p>
            ))}
            {detail.isSuccess && (detail.data?.chunks.length ?? 0) === 0 ? <p>No indexed passages yet.</p> : null}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
