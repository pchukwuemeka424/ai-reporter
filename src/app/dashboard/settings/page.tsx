"use client";

import { FormEvent, Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import {
  Cpu,
  Layers3,
  MoreHorizontal,
  Pencil,
  Plus,
  Send,
  Settings2,
  Shield,
  Workflow,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { ErrorNote, LoadingNote, SuccessNote, useAction } from "@/components/ui/feedback";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { TelegramCredentialFields } from "@/components/dashboard/telegram-fields";
import { useHydrated } from "@/hooks/use-hydrated";
import { LLM_PROVIDER_LABELS, LLM_PROVIDERS, type LlmModelOption, type LlmProviderName } from "@/lib/llm/types";
import { OPENROUTER_AGENT_MODELS, OPENROUTER_FALLBACK_RECOMMENDATION, recommendationFor } from "@/lib/llm/recommendations";
import { COUNTRY_SUGGESTIONS, DEFAULT_AUDIENCE, DEFAULT_BRAND_VOICE, DEFAULT_REGION, DEFAULT_TECHNICAL_DEPTH, DESK_AGENTS, RETIRED_PILLAR_KEYS } from "@/config/defaults";
import { cn } from "@/lib/utils";

type SettingsTab = "general" | "models" | "publishing" | "pillars" | "workflow" | "security";
type ModelKey = string;

interface SettingsPayload {
  settings: {
    timezone?: string;
    dailyHour?: number;
    dailyMinute?: number;
    dailyTopicCount?: number;
    topicRepeatDays?: number;
    qualityMinimumScore?: number;
    maxRevisionAttempts?: number;
    publishingPaused?: boolean;
    appName?: string;
    logoConfigured?: boolean;
    logoUpdatedAt?: string | null;
    mail?: {
      provider?: "smtp" | "resend";
      fromEmail?: string;
      fromName?: string;
      smtpHost?: string;
      smtpPort?: number;
      smtpSecure?: boolean;
      smtpUsername?: string;
      emailApprovedCopy?: boolean;
      approvalCopyEmail?: string;
    };
    llm?: Partial<Record<"defaultProvider" | "customName" | "customBaseUrl" | "fallbackModel" | "writingModel" | "researchModel" | "analysisModel" | "factCheckingModel" | "editorialModel", string>> & {
      agentModels?: Record<string, string>;
    };
    telegramAuthorizedUserIds?: string[];
    credentials?: {
      openrouterConfigured?: boolean;
      openaiConfigured?: boolean;
      anthropicConfigured?: boolean;
      cheapinferenceConfigured?: boolean;
      customConfigured?: boolean;
      ollamaConfigured?: boolean;
      telegramConfigured?: boolean;
      smtpConfigured?: boolean;
      resendConfigured?: boolean;
      openrouterMasked?: string;
      openaiMasked?: string;
      anthropicMasked?: string;
      cheapinferenceMasked?: string;
      cheapinferenceBaseUrl?: string;
      customMasked?: string;
    };
  };
  pillars: Array<{ key: string; name: string; description: string; enabled: boolean; topics?: string[] }>;
}

interface ClientRecord {
  _id: string;
  name: string;
  timezone: string;
  generationHour?: number;
  generationMinute?: number;
  dailyTopicCount?: number;
  topicRepeatDays?: number;
  qualityMinimumScore?: number;
  publishingPaused?: boolean;
  brandVoice?: string;
  audience?: string;
  regionalRelevance?: string;
  technicalDepth?: string;
  postLength?: string;
}

interface SocialPayload {
  accounts: Array<{ platform: string; pageName: string; pageId: string; expiresAt?: string }>;
  pending: { platform: string; pages: Array<{ pageId: string; pageName: string }> } | null;
}

interface BoardPayload {
  pillars: Array<{ key: string; name: string; description: string; enabled: boolean; topicCount: number }>;
}

const TABS: Array<{ id: SettingsTab; label: string; icon: typeof Settings2 }> = [
  { id: "general", label: "General", icon: Settings2 },
  { id: "models", label: "AI Models & Keys", icon: Cpu },
  { id: "publishing", label: "Publishing", icon: Send },
  { id: "pillars", label: "Content Pillars", icon: Layers3 },
  { id: "workflow", label: "Workflow", icon: Workflow },
  { id: "security", label: "Security", icon: Shield },
];

const MODEL_ROWS: Array<{ role: ModelKey; purpose: string; fallback?: string }> = [
  ...DESK_AGENTS.map((agent) => ({ role: agent.key, purpose: `${agent.label}: ${agent.purpose}`, fallback: agent.defaultModel })),
  { role: "fallbackModel", purpose: "Fallback model", fallback: "openai/gpt-4o-mini" },
];

const TIMEZONES = ["Europe/London", "Europe/Paris", "America/New_York", "America/Los_Angeles", "Asia/Dubai", "UTC"];

function ConnectionError() {
  const error = useSearchParams().get("error");
  return error ? <ErrorNote error={new Error(error)} /> : null;
}

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function providerLabel(provider: string | undefined) {
  const key = (provider || "openrouter") as LlmProviderName;
  return LLM_PROVIDER_LABELS[key] ?? provider ?? "OpenRouter";
}

function providerConnected(provider: string | undefined, credentials: SettingsPayload["settings"]["credentials"]) {
  const key = (provider || "openrouter").toLowerCase();
  if (key === "openai") return Boolean(credentials?.openaiConfigured);
  if (key === "anthropic") return Boolean(credentials?.anthropicConfigured);
  if (key === "cheapinference") return Boolean(credentials?.cheapinferenceConfigured);
  if (key === "custom") return Boolean(credentials?.customConfigured);
  if (key === "ollama") return Boolean(credentials?.ollamaConfigured ?? true);
  return Boolean(credentials?.openrouterConfigured);
}

const PROVIDER_KEY_FIELDS: Array<{
  id: LlmProviderName;
  secret?: "openrouterApiKey" | "openaiApiKey" | "anthropicApiKey" | "cheapinferenceApiKey" | "customApiKey";
  masked?: keyof NonNullable<SettingsPayload["settings"]["credentials"]>;
  configured?: keyof NonNullable<SettingsPayload["settings"]["credentials"]>;
}> = [
  { id: "openrouter", secret: "openrouterApiKey", masked: "openrouterMasked", configured: "openrouterConfigured" },
  { id: "openai", secret: "openaiApiKey", masked: "openaiMasked", configured: "openaiConfigured" },
  { id: "anthropic", secret: "anthropicApiKey", masked: "anthropicMasked", configured: "anthropicConfigured" },
  { id: "cheapinference", secret: "cheapinferenceApiKey", masked: "cheapinferenceMasked", configured: "cheapinferenceConfigured" },
  { id: "custom", secret: "customApiKey", masked: "customMasked", configured: "customConfigured" },
  { id: "ollama", configured: "ollamaConfigured" },
];

export default function SettingsPage() {
  return (
    <Suspense fallback={<LoadingNote label="Loading settings…" />}>
      <SettingsView />
    </Suspense>
  );
}

function SettingsView() {
  const { clientId } = useClient();
  const hydrated = useHydrated();
  const searchParams = useSearchParams();
  const pendingId = searchParams.get("pending");
  const queryClient = useQueryClient();
  const action = useAction();
  const [tab, setTab] = useState<SettingsTab>(pendingId || searchParams.get("error") ? "publishing" : "models");
  const [openrouterApiKey, setOpenrouterApiKey] = useState("");
  const [openaiApiKey, setOpenaiApiKey] = useState("");
  const [anthropicApiKey, setAnthropicApiKey] = useState("");
  const [cheapinferenceApiKey, setCheapinferenceApiKey] = useState("");
  const [customApiKey, setCustomApiKey] = useState("");
  const [customName, setCustomName] = useState("");
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const [defaultProvider, setDefaultProvider] = useState("");
  const [modelDrafts, setModelDrafts] = useState<Partial<Record<ModelKey, string>>>({});
  const [telegramBotToken, setTelegramBotToken] = useState("");
  const [telegramIds, setTelegramIds] = useState("");
  const [paused, setPaused] = useState<boolean | null>(null);
  const [hour, setHour] = useState<string>("");
  const [minute, setMinute] = useState<string>("");
  const [timezone, setTimezone] = useState("");
  const [region, setRegion] = useState<string | null>(null);
  const [depth, setDepth] = useState("");
  const [postLength, setPostLength] = useState("");
  const [repeatDays, setRepeatDays] = useState("");
  const [quality, setQuality] = useState("");
  const [revisions, setRevisions] = useState("");
  const [editRole, setEditRole] = useState<ModelKey | null>(null);
  const [brandVoice, setBrandVoice] = useState("");
  const [audience, setAudience] = useState("");
  const [editModel, setEditModel] = useState("");
  const [pillarOpen, setPillarOpen] = useState(false);
  const [editPillar, setEditPillar] = useState<BoardPayload["pillars"][number] | null>(null);
  const [appName, setAppName] = useState("");
  const [mailProvider, setMailProvider] = useState("");
  const [fromEmail, setFromEmail] = useState<string | null>(null);
  const [fromName, setFromName] = useState<string | null>(null);
  const [smtpHost, setSmtpHost] = useState<string | null>(null);
  const [smtpPort, setSmtpPort] = useState<string | null>(null);
  const [smtpUsername, setSmtpUsername] = useState<string | null>(null);
  const [smtpPassword, setSmtpPassword] = useState("");
  const [resendApiKey, setResendApiKey] = useState("");
  const [approvalCopyEmail, setApprovalCopyEmail] = useState<string | null>(null);
  const [smtpSecure, setSmtpSecure] = useState<boolean | null>(null);
  const [emailApprovedCopy, setEmailApprovedCopy] = useState<boolean | null>(null);

  const settingsQuery = useQuery({
    queryKey: ["settings"],
    queryFn: () => apiGet<SettingsPayload>("/api/settings"),
  });
  const clientQuery = useQuery({
    queryKey: ["client", clientId],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<ClientRecord>(`/api/clients/${clientId}`),
  });
  const socialQuery = useQuery({
    queryKey: ["social", clientId, pendingId],
    enabled: Boolean(clientId),
    queryFn: () =>
      apiGet<SocialPayload>(`/api/social/accounts?clientId=${clientId}${pendingId ? `&pending=${pendingId}` : ""}`),
  });
  const boardQuery = useQuery({
    queryKey: ["pillars-board", clientId],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<BoardPayload>(withClientId("/api/pillars/board", clientId)),
  });

  const settings = settingsQuery.data?.settings;
  const client = clientQuery.data;
  const credentials = settings?.credentials;
  const publishingPaused = paused ?? Boolean(client?.publishingPaused || settings?.publishingPaused);
  const generationHour = hour || String(client?.generationHour ?? settings?.dailyHour ?? 6);
  const generationMinute = minute || String(client?.generationMinute ?? settings?.dailyMinute ?? 0);
  const selectedTimezone = timezone || client?.timezone || settings?.timezone || "Europe/London";
  const selectedRegion = region ?? (client?.regionalRelevance || DEFAULT_REGION);
  const selectedDepth = depth || client?.technicalDepth || DEFAULT_TECHNICAL_DEPTH;
  const selectedLength = postLength || client?.postLength || "medium";
  const selectedRepeatDays = repeatDays || String(client?.topicRepeatDays ?? settings?.topicRepeatDays ?? 90);
  const selectedQuality = quality || String(client?.qualityMinimumScore ?? settings?.qualityMinimumScore ?? 80);
  const selectedRevisions = revisions || String(settings?.maxRevisionAttempts ?? 3);
  const selectedAppName = appName || settings?.appName || "AI Risk Desk";
  const selectedBrandVoice = brandVoice || client?.brandVoice || DEFAULT_BRAND_VOICE;
  const selectedAudience = audience || client?.audience || DEFAULT_AUDIENCE;
  const selectedMailProvider = mailProvider || settings?.mail?.provider || "smtp";
  const selectedFromEmail = fromEmail ?? settings?.mail?.fromEmail ?? "";
  const selectedFromName = fromName ?? settings?.mail?.fromName ?? "";
  const selectedSmtpHost = smtpHost ?? settings?.mail?.smtpHost ?? "";
  const selectedSmtpPort = smtpPort ?? String(settings?.mail?.smtpPort ?? 587);
  const selectedSmtpUsername = smtpUsername ?? settings?.mail?.smtpUsername ?? "";
  const selectedApprovalCopyEmail = approvalCopyEmail ?? settings?.mail?.approvalCopyEmail ?? "";
  const selectedSmtpSecure = smtpSecure ?? Boolean(settings?.mail?.smtpSecure);
  const selectedEmailApprovedCopy = emailApprovedCopy ?? Boolean(settings?.mail?.emailApprovedCopy);
  const logoSrc = settings?.logoConfigured
    ? `/api/settings/logo?v=${encodeURIComponent(String(settings.logoUpdatedAt ?? ""))}`
    : "";
  const pillars = (boardQuery.data?.pillars ?? settingsQuery.data?.pillars.map((pillar) => ({ ...pillar, topicCount: 0 })) ?? []).filter(
    (pillar) => !RETIRED_PILLAR_KEYS.includes(pillar.key),
  );
  const accounts = socialQuery.data?.accounts ?? [];

  const activeProvider = defaultProvider || settings?.llm?.defaultProvider || "openrouter";
  const activeProviderLabel = providerLabel(activeProvider);
  const selectedCustomName = customName || settings?.llm?.customName || "";
  const selectedCustomBaseUrl = customBaseUrl || settings?.llm?.customBaseUrl || "";
  const selectedTelegramIds = telegramIds || (settings?.telegramAuthorizedUserIds ?? []).join(", ");
  const modelsQuery = useQuery({
    queryKey: ["llm-models", activeProvider],
    queryFn: () =>
      apiGet<{ models: LlmModelOption[]; source: string; availableIds?: string[] }>(
        `/api/llm/models?provider=${encodeURIComponent(activeProvider)}`,
      ),
  });
  const catalog = modelsQuery.data?.models ?? [];
  const availableIds = modelsQuery.data?.source === "live" && modelsQuery.data.availableIds
    ? new Set(modelsQuery.data.availableIds)
    : null;
  const models = useMemo(
    () =>
      MODEL_ROWS.map((row) => {
        const saved =
          row.role === "fallbackModel"
            ? settings?.llm?.fallbackModel
            : settings?.llm?.agentModels?.[row.role];
        const model = modelDrafts[row.role] ?? saved ?? row.fallback ?? "";
        return {
          ...row,
          model: model || "Not set",
          provider: model ? activeProviderLabel : "—",
          connected: model ? providerConnected(activeProvider, credentials) : false,
        };
      }),
    [activeProvider, activeProviderLabel, credentials, modelDrafts, settings?.llm],
  );

  async function refresh() {
    await Promise.all([
      settingsQuery.refetch(),
      clientQuery.refetch(),
      socialQuery.refetch(),
      boardQuery.refetch(),
      queryClient.invalidateQueries({ queryKey: ["clients"] }),
      queryClient.invalidateQueries({ queryKey: ["pillars", clientId] }),
    ]);
  }

  function saveChanges() {
    void action.run("save", async () => {
      await apiSend("/api/settings", "PATCH", {
        timezone: selectedTimezone,
        dailyHour: Number(generationHour),
        dailyMinute: Number(generationMinute),
        dailyTopicCount: 1,
        topicRepeatDays: Number(selectedRepeatDays),
        qualityMinimumScore: Number(selectedQuality),
        maxRevisionAttempts: Number(selectedRevisions),
        publishingPaused,
        appName: selectedAppName,
        mail: {
          provider: selectedMailProvider === "resend" ? "resend" : "smtp",
          fromEmail: selectedFromEmail,
          fromName: selectedFromName,
          smtpHost: selectedSmtpHost,
          smtpPort: Number(selectedSmtpPort) || 587,
          smtpSecure: selectedSmtpSecure,
          smtpUsername: selectedSmtpUsername,
          emailApprovedCopy: selectedEmailApprovedCopy,
          approvalCopyEmail: selectedApprovalCopyEmail,
        },
        telegramAuthorizedUserIds: selectedTelegramIds,
        llm: {
          defaultProvider: activeProvider as LlmProviderName,
          customName: selectedCustomName,
          customBaseUrl: selectedCustomBaseUrl,
          fallbackModel: modelDrafts.fallbackModel ?? settings?.llm?.fallbackModel ?? "",
          agentModels: Object.fromEntries(
            DESK_AGENTS.map((agent) => [
              agent.key,
              modelDrafts[agent.key] ?? settings?.llm?.agentModels?.[agent.key] ?? agent.defaultModel,
            ]),
          ),
        },
        secrets: {
          openrouterApiKey,
          openaiApiKey,
          anthropicApiKey,
          cheapinferenceApiKey,
          customApiKey,
          telegramBotToken,
          smtpPassword,
          resendApiKey,
        },
      });
      if (clientId) {
        await apiSend(`/api/clients/${clientId}`, "PATCH", {
          timezone: selectedTimezone,
          generationHour: Number(generationHour),
          generationMinute: Number(generationMinute),
          dailyTopicCount: 1,
          topicRepeatDays: Number(selectedRepeatDays),
          qualityMinimumScore: Number(selectedQuality),
          publishingPaused,
          brandVoice: selectedBrandVoice,
          audience: selectedAudience,
          regionalRelevance: selectedRegion.trim() || DEFAULT_REGION,
          technicalDepth: selectedDepth,
          postLength: selectedLength,
        });
      }
      setOpenrouterApiKey("");
      setOpenaiApiKey("");
      setAnthropicApiKey("");
      setCheapinferenceApiKey("");
      setCustomApiKey("");
      setTelegramBotToken("");
      setModelDrafts({});
      setSmtpPassword("");
      setResendApiKey("");
      await refresh();
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
      return "Settings saved.";
    });
  }

  function resetDefaults() {
    void action.run("reset", async () => {
      await apiSend("/api/settings", "PATCH", {
        timezone: "Europe/London",
        dailyHour: 6,
        dailyMinute: 0,
        dailyTopicCount: 1,
        topicRepeatDays: 90,
        qualityMinimumScore: 80,
        maxRevisionAttempts: 3,
        publishingPaused: false,
        appName: "AI Risk Desk",
        mail: { emailApprovedCopy: false },
        llm: {
          defaultProvider: "openrouter",
          fallbackModel: "openai/gpt-4o-mini",
          agentModels: Object.fromEntries(DESK_AGENTS.map((agent) => [agent.key, agent.defaultModel])),
        },
      });
      if (clientId) {
        await apiSend(`/api/clients/${clientId}`, "PATCH", {
          timezone: "Europe/London",
          generationHour: 6,
          generationMinute: 0,
          dailyTopicCount: 1,
          topicRepeatDays: 90,
          qualityMinimumScore: 80,
          publishingPaused: false,
          brandVoice: DEFAULT_BRAND_VOICE,
          audience: DEFAULT_AUDIENCE,
          regionalRelevance: DEFAULT_REGION,
          technicalDepth: DEFAULT_TECHNICAL_DEPTH,
          postLength: "medium",
        });
      }
      setPaused(false);
      setHour("6");
      setMinute("0");
      setTimezone("Europe/London");
      setRegion(DEFAULT_REGION);
      setDepth(DEFAULT_TECHNICAL_DEPTH);
      setPostLength("medium");
      setRepeatDays("90");
      setQuality("80");
      setRevisions("3");
      setAppName("AI Risk Desk");
      setBrandVoice(DEFAULT_BRAND_VOICE);
      setAudience(DEFAULT_AUDIENCE);
      setEmailApprovedCopy(false);
      await refresh();
      return "Defaults restored. Saved API keys were left unchanged.";
    });
  }

  function uploadLogo(file: File | undefined) {
    if (!file) return;
    void action.run("logo", async () => {
      const form = new FormData();
      form.set("file", file);
      await apiSend("/api/settings/logo", "POST", form);
      await settingsQuery.refetch();
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
      return "Logo updated.";
    });
  }

  function connect(platform: "linkedin" | "facebook") {
    if (!clientId) return;
    void action.run(platform, async () => {
      const result = await apiGet<{ url: string }>(`/api/social/${platform}/start?clientId=${clientId}`);
      window.location.assign(result.url);
      return "Opening the network login.";
    });
  }

  function choose(pageId: string) {
    if (!pendingId || !clientId) return;
    void action.run("page", async () => {
      await apiSend(`/api/social/accounts?clientId=${clientId}`, "POST", { pendingId, pageId });
      await socialQuery.refetch();
      return "Page connected.";
    });
  }

  function useRecommendedModels() {
    setDefaultProvider("openrouter");
    setModelDrafts((current) => ({
      ...current,
      ...OPENROUTER_AGENT_MODELS,
      fallbackModel: OPENROUTER_FALLBACK_RECOMMENDATION.model,
    }));
  }

  function saveModel(event: FormEvent) {
    event.preventDefault();
    if (!editRole || !editModel.trim()) return;
    void action.run("model", async () => {
      await apiSend(
        "/api/settings",
        "PATCH",
        editRole === "fallbackModel"
          ? { llm: { fallbackModel: editModel.trim() } }
          : { llm: { agentModels: { [editRole]: editModel.trim() } } },
      );
      setEditRole(null);
      setModelDrafts((current) => ({ ...current, [editRole]: editModel.trim() }));
      await settingsQuery.refetch();
      return "Model saved.";
    });
  }

  function savePillar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void action.run("pillar", async () => {
      if (editPillar) {
        await apiSend("/api/pillars", "PATCH", {
          key: editPillar.key,
          name: String(form.get("name")),
          description: String(form.get("description")),
        });
      } else {
        await apiSend(withClientId("/api/pillars", clientId), "POST", {
          name: String(form.get("name")),
          description: String(form.get("description")),
        });
      }
      setPillarOpen(false);
      setEditPillar(null);
      await refresh();
      return editPillar ? "Pillar updated." : "Pillar added.";
    });
  }

  const showModels = tab === "models";
  const showPublishing = tab === "models" || tab === "publishing";
  const showPillars = tab === "models" || tab === "pillars";
  const minuteOptions = Array.from(new Set([0, 15, 30, 45, Number(generationMinute)])).sort((left, right) => left - right);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#10284a] dark:text-white">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">Configure AI models, publishing, content pillars, branding and mail.</p>
      </div>

      <div className="flex flex-wrap gap-2">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={cn(
              "inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-medium",
              tab === item.id ? "bg-[#10284a] text-white" : "bg-white text-slate-600 shadow-xs",
            )}
          >
            <item.icon className="size-3.5" />
            {item.label}
          </button>
        ))}
      </div>

      <ErrorNote error={settingsQuery.error ?? clientQuery.error ?? socialQuery.error ?? boardQuery.error ?? action.error} />
      <SuccessNote message={action.message} />
      <ConnectionError />
      {settingsQuery.isPending ? <LoadingNote label="Loading settings…" /> : null}

      <div className="grid min-w-0 gap-4 @4xl/main:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-4">
          {tab === "general" ? (
            <>
              <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
                <div className="mb-3 text-sm font-semibold text-[#10284a] dark:text-white">Branding</div>
                <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_180px]">
                  <div className="grid gap-2">
                    <Label htmlFor="appName">App name</Label>
                    <Input id="appName" value={selectedAppName} onChange={(event) => setAppName(event.target.value)} maxLength={80} />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="logoFile">Logo</Label>
                    <div className="flex items-center gap-3">
                      <div className="flex size-12 items-center justify-center overflow-hidden rounded-xl bg-[#10284a] text-white">
                        {logoSrc ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={logoSrc} alt="" className="size-12 object-cover" />
                        ) : (
                          <Shield className="size-4" />
                        )}
                      </div>
                      <Input
                        id="logoFile"
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="text-xs"
                        onChange={(event) => {
                          uploadLogo(event.target.files?.[0]);
                          event.target.value = "";
                        }}
                      />
                    </div>
                    <div className="text-xs text-muted-foreground">PNG, JPEG, or WebP up to 1 MB.</div>
                  </div>
                </div>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <Label htmlFor="brandVoice">Writing voice</Label>
                    <Textarea id="brandVoice" value={selectedBrandVoice} onChange={(event) => setBrandVoice(event.target.value)} maxLength={500} />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="audience">Audience</Label>
                    <Textarea id="audience" value={selectedAudience} onChange={(event) => setAudience(event.target.value)} maxLength={500} />
                  </div>
                  <div className="grid content-start gap-2">
                    <Label htmlFor="region">Audience region</Label>
                    <Input id="region" list="region-options" value={selectedRegion} onChange={(event) => setRegion(event.target.value)} maxLength={200} />
                    <datalist id="region-options">
                      {COUNTRY_SUGGESTIONS.map((option) => <option key={option} value={option} />)}
                    </datalist>
                    <p className="text-xs text-muted-foreground">Global keeps posts free of country-specific references unless a subject requires one.</p>
                  </div>
                  <div className="grid content-start gap-2">
                    <Label htmlFor="depth">Technical depth</Label>
                    <NativeSelect id="depth" className="w-full" value={selectedDepth} onChange={(event) => setDepth(event.target.value)}>
                      <option value="accessible">Accessible</option>
                      <option value="balanced">Balanced</option>
                      <option value="technical">Technical</option>
                    </NativeSelect>
                  </div>
                  <div className="grid content-start gap-2">
                    <Label htmlFor="postLength">Post length</Label>
                    <NativeSelect id="postLength" className="w-full" value={selectedLength} onChange={(event) => setPostLength(event.target.value)}>
                      <option value="short">Short (up to 1,200 characters)</option>
                      <option value="medium">Medium (up to 2,500 characters)</option>
                      <option value="long">Long (up to 3,000 characters)</option>
                    </NativeSelect>
                  </div>
                </div>
              </section>

              <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-[#10284a] dark:text-white">Mail</div>
                    <div className="text-xs text-muted-foreground">Configure SMTP or Resend, then choose which provider sends approved copies.</div>
                  </div>
                  <span className={cn("text-xs font-medium", selectedMailProvider === "resend" ? (credentials?.resendConfigured ? "text-emerald-600" : "text-amber-600") : credentials?.smtpConfigured ? "text-emerald-600" : "text-amber-600")}>
                    {selectedMailProvider === "resend"
                      ? credentials?.resendConfigured
                        ? "Resend configured"
                        : "Resend missing"
                      : credentials?.smtpConfigured
                        ? "SMTP configured"
                        : "SMTP missing"}
                  </span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <Label htmlFor="mailProvider">Active provider</Label>
                    <NativeSelect id="mailProvider" value={selectedMailProvider} onChange={(event) => setMailProvider(event.target.value)} className="w-full">
                      <option value="smtp">SMTP</option>
                      <option value="resend">Resend</option>
                    </NativeSelect>
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="fromEmail">From email</Label>
                    <Input id="fromEmail" type="email" value={selectedFromEmail} onChange={(event) => setFromEmail(event.target.value)} />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="fromName">From name</Label>
                    <Input id="fromName" value={selectedFromName} onChange={(event) => setFromName(event.target.value)} />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="approvalCopyEmail">Approved-copy recipient</Label>
                    <Input id="approvalCopyEmail" type="email" value={selectedApprovalCopyEmail} onChange={(event) => setApprovalCopyEmail(event.target.value)} />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="smtpHost">SMTP host</Label>
                    <Input id="smtpHost" value={selectedSmtpHost} onChange={(event) => setSmtpHost(event.target.value)} />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="smtpPort">SMTP port</Label>
                    <Input id="smtpPort" type="number" min={1} max={65535} value={selectedSmtpPort} onChange={(event) => setSmtpPort(event.target.value)} />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="smtpUsername">SMTP username</Label>
                    <Input id="smtpUsername" value={selectedSmtpUsername} onChange={(event) => setSmtpUsername(event.target.value)} />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="smtpPassword">SMTP password</Label>
                    <Input
                      id="smtpPassword"
                      type="password"
                      value={smtpPassword}
                      onChange={(event) => setSmtpPassword(event.target.value)}
                      placeholder={credentials?.smtpConfigured ? "Leave blank to keep the saved password" : "SMTP password"}
                    />
                  </div>
                  <div className="grid gap-2 sm:col-span-2">
                    <Label htmlFor="resendApiKey">Resend API key</Label>
                    <Input
                      id="resendApiKey"
                      type="password"
                      value={resendApiKey}
                      onChange={(event) => setResendApiKey(event.target.value)}
                      placeholder={credentials?.resendConfigured ? "Leave blank to keep the saved key" : "Resend API key"}
                    />
                    <div className="flex flex-wrap gap-3 text-xs">
                      <span className={credentials?.smtpConfigured ? "text-emerald-600" : "text-amber-600"}>SMTP {credentials?.smtpConfigured ? "configured" : "missing"}</span>
                      <span className={credentials?.resendConfigured ? "text-emerald-600" : "text-amber-600"}>Resend {credentials?.resendConfigured ? "configured" : "missing"}</span>
                    </div>
                  </div>
                </div>
                <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-[#eef3f8] px-3 py-3">
                  <div>
                    <div className="text-sm font-medium text-[#10284a] dark:text-white">Use TLS for SMTP</div>
                    <div className="text-xs text-muted-foreground">Turn on for port 465. Leave off for STARTTLS on 587.</div>
                  </div>
                  <Switch checked={selectedSmtpSecure} onCheckedChange={setSmtpSecure} aria-label="Use TLS for SMTP" />
                </div>
                <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-[#eef3f8] px-3 py-3">
                  <div>
                    <div className="text-sm font-medium text-[#10284a] dark:text-white">Email a copy of approved posts</div>
                    <div className="text-xs text-muted-foreground">When this is on, an approved post is emailed to the recipient saved above.</div>
                  </div>
                  <Switch checked={selectedEmailApprovedCopy} onCheckedChange={setEmailApprovedCopy} aria-label="Email a copy of approved posts" />
                </div>
              </section>
            </>
          ) : null}

          {tab === "general" || tab === "workflow" ? (
            <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
              <div className="mb-3 text-sm font-semibold text-[#10284a] dark:text-white">{tab === "workflow" ? "Workflow" : "General"}</div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-2">
                  <Label htmlFor="topicCount">Posts per day</Label>
                  <Input id="topicCount" value="1 post, shared by LinkedIn and Facebook" readOnly disabled />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="repeatDays">Topic repeat days</Label>
                  <Input id="repeatDays" type="number" min={1} max={365} value={selectedRepeatDays} onChange={(event) => setRepeatDays(event.target.value)} />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="quality">Quality minimum score</Label>
                  <Input id="quality" type="number" min={0} max={100} value={selectedQuality} onChange={(event) => setQuality(event.target.value)} />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="revisions">Max revision attempts</Label>
                  <Input id="revisions" type="number" min={1} max={6} value={selectedRevisions} onChange={(event) => setRevisions(event.target.value)} />
                  <p className="text-xs text-muted-foreground">At most two rewrites are used in each generation attempt.</p>
                </div>
              </div>
            </section>
          ) : null}

          {showModels ? (
            <>
            <section className="min-w-0 rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-[#10284a] dark:text-white">AI Models & Keys</div>
                  <div className="text-xs text-muted-foreground">Choose the default provider, then pick a model for each agent role.</div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    Active provider: <span className="font-medium text-[#10284a] dark:text-white">{activeProviderLabel}</span>
                    {modelsQuery.data?.source === "live" ? ". Model list loaded from the provider." : ". Showing saved and fallback models."}
                  </div>
                </div>
              </div>
              <div className="mb-4 grid gap-2 sm:max-w-sm">
                <Label htmlFor="defaultProvider">Default provider</Label>
                <NativeSelect id="defaultProvider" value={activeProvider} onChange={(event) => setDefaultProvider(event.target.value)} className="w-full">
                  {LLM_PROVIDERS.map((provider) => (
                    <option key={provider} value={provider}>{providerLabel(provider)}</option>
                  ))}
                </NativeSelect>
              </div>
              <div className="mb-4 flex flex-col gap-3 rounded-xl border bg-muted/30 p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-xs text-muted-foreground">
                  <p className="text-sm font-medium text-foreground">Recommended models for better writing</p>
                  <p className="mt-1">
                    Use OpenRouter with stronger models for writing and editing, a separate model for review, and lower-cost models for research and safety.
                    Prices are in USD per million input and output tokens.
                  </p>
                  {!credentials?.openrouterConfigured && !openrouterApiKey ? (
                    <p className="mt-1 text-amber-600">Add an OpenRouter API key under Providers before saving.</p>
                  ) : null}
                </div>
                <Button type="button" variant="outline" className="shrink-0" onClick={useRecommendedModels}>
                  Use recommended OpenRouter models
                </Button>
              </div>
              {(Object.keys(modelDrafts).length > 0 || activeProvider !== (settings?.llm?.defaultProvider || activeProvider)) && (
                <p className="mb-3 text-xs text-muted-foreground">Review your model choices, then select Save Changes to apply them.</p>
              )}
              <Table className="max-md:block">
                <TableHeader className="max-md:hidden">
                  <TableRow>
                    <TableHead>#</TableHead>
                    <TableHead>Model / Provider</TableHead>
                    <TableHead>Purpose</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="max-md:block">
                  {models.map((row, index) => {
                    const current =
                      modelDrafts[row.role] ??
                      (row.role === "fallbackModel" ? settings?.llm?.fallbackModel : settings?.llm?.agentModels?.[row.role]) ??
                      row.fallback ??
                      "";
                    const options = current && !catalog.some((item) => item.id === current)
                      ? [{ id: current, name: current }, ...catalog]
                      : catalog;
                    const recommendation = recommendationFor(row.role);
                    const recommendedLive = activeProvider === "openrouter"
                      ? catalog.find((item) => item.id === recommendation?.model)
                      : undefined;
                    const inputPrice = recommendedLive?.inputPerMillion ?? recommendation?.inputPerMillion;
                    const outputPrice = recommendedLive?.outputPerMillion ?? recommendation?.outputPerMillion;
                    const unavailable = Boolean(current && availableIds && !availableIds.has(current));
                    const recommendationUnavailable = Boolean(
                      recommendation && activeProvider === "openrouter" && availableIds && !availableIds.has(recommendation.model),
                    );
                    const usingRecommendation = activeProvider === "openrouter" && current === recommendation?.model;
                    return (
                    <TableRow key={row.role} className="max-md:flex max-md:flex-col max-md:py-2">
                      <TableCell className="max-md:hidden">{index + 1}</TableCell>
                      <TableCell className="max-md:order-2 max-md:block">
                        <div className="flex min-w-0 md:min-w-[220px] flex-wrap items-center gap-2">
                          <NativeSelect
                            aria-label={`${row.purpose} model`}
                            value={current}
                            onChange={(event) => setModelDrafts((drafts) => ({ ...drafts, [row.role]: event.target.value }))}
                            className="w-full min-w-0 md:min-w-[200px]"
                          >
                            <option value="">Select a model</option>
                            {options.map((item) => (
                              <option key={item.id} value={item.id}>{item.name === item.id ? item.id : `${item.name} (${item.id})`}</option>
                            ))}
                          </NativeSelect>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">{row.provider}</span>
                        </div>
                      </TableCell>
                      <TableCell className="min-w-0 whitespace-normal max-md:order-1 max-md:block md:min-w-[260px]">
                        <span className="rounded-full bg-[#eef4ff] px-2 py-0.5 text-[11px] font-medium text-[#1d4ed8]">{row.purpose}</span>
                        {recommendation ? (
                          <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                            <p className="font-medium text-foreground">
                              Recommended{activeProvider === "openrouter" ? "" : " for OpenRouter"}: {recommendation.name}
                            </p>
                            <p>{recommendation.reason}</p>
                            {inputPrice !== undefined && outputPrice !== undefined ? (
                              <p>${inputPrice} input / ${outputPrice} output per 1M tokens</p>
                            ) : null}
                            {recommendationUnavailable ? (
                              <p className="text-amber-600">This recommendation is not currently listed by OpenRouter.</p>
                            ) : usingRecommendation ? (
                              <p className="text-emerald-600">Recommended model selected</p>
                            ) : (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                aria-label={`Use recommended model for ${row.purpose}`}
                                onClick={() => {
                                  setDefaultProvider("openrouter");
                                  setModelDrafts((drafts) => ({ ...drafts, [row.role]: recommendation.model }));
                                }}
                              >
                                Use recommendation
                              </Button>
                            )}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell className="max-md:order-3 max-md:block">
                        <span className={cn("text-xs font-medium", row.connected && !unavailable ? "text-emerald-600" : "text-amber-600")}>
                          {unavailable ? `Not available on ${activeProviderLabel}` : row.connected ? "Connected" : "Not configured"}
                        </span>
                      </TableCell>
                    </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </section>
            <section className="min-w-0 rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
              <div className="mb-3 text-sm font-semibold text-[#10284a] dark:text-white">Providers</div>
              <p className="mb-4 text-xs text-muted-foreground">Save a key for any provider, then set it as the default. Blank keys keep the saved value.</p>
              <div className="grid gap-3">
                {PROVIDER_KEY_FIELDS.map((provider) => {
                  const configured = Boolean(provider.configured && credentials?.[provider.configured]);
                  const masked = provider.masked ? String(credentials?.[provider.masked] ?? "") : "";
                  const value =
                    provider.secret === "openrouterApiKey" ? openrouterApiKey
                    : provider.secret === "openaiApiKey" ? openaiApiKey
                    : provider.secret === "anthropicApiKey" ? anthropicApiKey
                    : provider.secret === "cheapinferenceApiKey" ? cheapinferenceApiKey
                    : customApiKey;
                  const setValue =
                    provider.secret === "openrouterApiKey" ? setOpenrouterApiKey
                    : provider.secret === "openaiApiKey" ? setOpenaiApiKey
                    : provider.secret === "anthropicApiKey" ? setAnthropicApiKey
                    : provider.secret === "cheapinferenceApiKey" ? setCheapinferenceApiKey
                    : setCustomApiKey;
                  return (
                    <div key={provider.id} className="rounded-xl border border-[#eef3f8] p-3">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="text-sm font-medium text-[#10284a]">{provider.id === "custom" && selectedCustomName ? selectedCustomName : providerLabel(provider.id)}</div>
                        <div className="flex items-center gap-2">
                          <span className={cn("text-xs font-medium", configured ? "text-emerald-600" : "text-amber-600")}>{configured ? "Configured" : "Missing"}</span>
                          <Button type="button" variant={activeProvider === provider.id ? "default" : "outline"} className="h-8 rounded-full px-3 text-xs" onClick={() => setDefaultProvider(provider.id)}>
                            {activeProvider === provider.id ? "Default" : "Set as default"}
                          </Button>
                        </div>
                      </div>
                      {provider.id === "custom" ? (
                        <div className="mb-2 grid gap-2 sm:grid-cols-2">
                          <Input value={selectedCustomName} onChange={(event) => setCustomName(event.target.value)} placeholder="Custom provider name" />
                          <Input value={selectedCustomBaseUrl} onChange={(event) => setCustomBaseUrl(event.target.value)} placeholder="https://api.example.com/v1" />
                        </div>
                      ) : null}
                      {provider.id === "cheapinference" ? (
                        <div className="mb-2 grid gap-1">
                          <div className="text-xs text-muted-foreground">OpenAI-compatible base URL</div>
                          <Input readOnly value={credentials?.cheapinferenceBaseUrl || "https://api.cheaperinference.com/v1"} />
                        </div>
                      ) : null}
                      {provider.secret ? (
                        <Input type="password" value={value} onChange={(event) => setValue(event.target.value)} placeholder={masked || "Leave blank to keep the saved key"} />
                      ) : (
                        <div className="text-xs text-muted-foreground">Ollama uses the local server URL from environment settings.</div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
            </>
          ) : null}

          {showPublishing ? (
            <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-[#10284a] dark:text-white">Publishing (Social Accounts)</div>
                  <div className="text-xs text-muted-foreground">Connect your social media accounts to copy and publish approved content.</div>
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" className="h-8 rounded-full px-3 text-xs" disabled={!clientId || action.pending !== null}>
                      <Plus className="size-3.5" />
                      Connect Account
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => connect("linkedin")}>Connect LinkedIn</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => connect("facebook")}>Connect Facebook</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <div className="space-y-3">
                {(["linkedin", "facebook"] as const).map((platform) => {
                  const account = accounts.find((item) => item.platform === platform);
                  return (
                    <div key={platform} className="flex flex-wrap items-center gap-3 rounded-xl border border-[#eef3f8] px-3 py-3">
                      <span className={cn("inline-flex size-9 items-center justify-center rounded-lg text-xs font-bold text-white", platform === "linkedin" ? "bg-[#0a66c2]" : "bg-[#1877f2]")}>
                        {platform === "linkedin" ? "in" : "f"}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium capitalize text-[#10284a]">{platform === "linkedin" ? "LinkedIn Page" : "Facebook Page"}</div>
                        <div className="text-xs text-muted-foreground">{account?.pageName || "No page connected"}</div>
                      </div>
                      <span className={cn("text-xs font-medium", account ? "text-emerald-600" : "text-slate-500")}>{account ? "Connected" : "Not connected"}</span>
                      <span className="text-xs text-muted-foreground">
                        {hydrated && account?.expiresAt ? `Token expires ${format(new Date(account.expiresAt), "d MMM yyyy")}` : account ? "Connected" : "—"}
                      </span>
                      <Switch checked={Boolean(account)} disabled aria-label={`${platform} connection`} />
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="size-8" aria-label={`${platform} actions`}>
                            <MoreHorizontal className="size-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => connect(platform)}>{account ? "Reconnect" : "Connect"}</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  );
                })}
              </div>
              {socialQuery.data?.pending ? (
                <div className="mt-4 space-y-2">
                  <p className="text-sm font-medium">Choose the {socialQuery.data.pending.platform} page</p>
                  {socialQuery.data.pending.pages.map((page) => (
                    <Button key={page.pageId} variant="outline" disabled={action.pending !== null} onClick={() => choose(page.pageId)}>
                      {page.pageName}
                    </Button>
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}

          {showPillars ? (
            <section className="min-w-0 rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-[#10284a] dark:text-white">Content Pillars</div>
                  <div className="text-xs text-muted-foreground">Define and manage the core themes that guide topic discovery and content generation.</div>
                </div>
                <Button variant="outline" className="h-8 rounded-full px-3 text-xs" onClick={() => { setEditPillar(null); setPillarOpen(true); }}>
                  <Plus className="size-3.5" />
                  Add Pillar
                </Button>
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>#</TableHead>
                    <TableHead>Pillar</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead>Topics</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pillars.map((pillar, index) => (
                    <TableRow key={pillar.key}>
                      <TableCell>{index + 1}</TableCell>
                      <TableCell className="font-medium text-[#10284a]">{pillar.name}</TableCell>
                      <TableCell className="max-w-[280px] whitespace-normal text-muted-foreground">{pillar.description}</TableCell>
                      <TableCell>{pillar.topicCount}</TableCell>
                      <TableCell>
                        <Switch
                          checked={pillar.enabled}
                          aria-label={`${pillar.name} enabled`}
                          onCheckedChange={(enabled) => {
                            void action.run(`pillar-${pillar.key}`, async () => {
                              await apiSend("/api/pillars", "PATCH", { key: pillar.key, enabled });
                              await refresh();
                              return enabled ? "Pillar enabled." : "Pillar disabled.";
                            });
                          }}
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" size="icon" className="size-8" aria-label={`Edit ${pillar.name}`} onClick={() => { setEditPillar(pillar); setPillarOpen(true); }}>
                            <Pencil className="size-4" />
                          </Button>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${pillar.name}`}>
                                <MoreHorizontal className="size-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onClick={() => { setEditPillar(pillar); setPillarOpen(true); }}>Edit pillar</DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </section>
          ) : null}

          {tab === "security" ? (
            <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
              <div className="mb-3 text-sm font-semibold text-[#10284a] dark:text-white">Security</div>
              <div className="grid gap-3">
                <div className="flex items-center justify-between rounded-xl border border-[#eef3f8] px-3 py-2 text-sm">
                  <span>OpenRouter</span>
                  <span className={credentials?.openrouterConfigured ? "text-emerald-600" : "text-amber-600"}>{credentials?.openrouterConfigured ? "Configured" : "Missing"}</span>
                </div>
                <div className="flex items-center justify-between rounded-xl border border-[#eef3f8] px-3 py-2 text-sm">
                  <span>OpenAI</span>
                  <span className={credentials?.openaiConfigured ? "text-emerald-600" : "text-amber-600"}>{credentials?.openaiConfigured ? "Configured" : "Missing"}</span>
                </div>
                <div className="flex items-center justify-between rounded-xl border border-[#eef3f8] px-3 py-2 text-sm">
                  <span>Anthropic</span>
                  <span className={credentials?.anthropicConfigured ? "text-emerald-600" : "text-amber-600"}>{credentials?.anthropicConfigured ? "Configured" : "Missing"}</span>
                </div>
                <div className="flex items-center justify-between rounded-xl border border-[#eef3f8] px-3 py-2 text-sm">
                  <span>CheapInference</span>
                  <span className={credentials?.cheapinferenceConfigured ? "text-emerald-600" : "text-amber-600"}>{credentials?.cheapinferenceConfigured ? "Configured" : "Missing"}</span>
                </div>
                <div className="flex items-center justify-between rounded-xl border border-[#eef3f8] px-3 py-2 text-sm">
                  <span>Telegram</span>
                  <span className={credentials?.telegramConfigured ? "text-emerald-600" : "text-amber-600"}>{credentials?.telegramConfigured ? "Configured" : "Missing"}</span>
                </div>
                <TelegramCredentialFields
                  active={tab === "security"}
                  token={telegramBotToken}
                  ids={selectedTelegramIds}
                  tokenConfigured={Boolean(credentials?.telegramConfigured)}
                  tokenLabel="Telegram bot token"
                  idsLabel="Telegram authorized user IDs"
                  onTokenChange={setTelegramBotToken}
                  onIdsChange={setTelegramIds}
                />
              </div>
            </section>
          ) : null}
        </div>

        <aside className="space-y-4">
          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-1 text-sm font-semibold text-[#10284a] dark:text-white">Publishing Controls</div>
            <p className="mb-3 text-xs text-muted-foreground">Control how and when content is published.</p>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium">Pause all automatic publishing</div>
                  <div className="text-xs text-muted-foreground">Stop scheduled publishing for all platforms.</div>
                </div>
                <Switch checked={publishingPaused} onCheckedChange={setPaused} aria-label="Pause all automatic publishing" />
              </div>
              <div className="grid gap-2">
                <Label>Default publishing time</Label>
                <div className="text-xs text-muted-foreground">
                  Time the daily content run starts. Delivery and newsletter schedules are on the{" "}
                  <a href="/dashboard/live" className="underline">Live Agents</a> page.
                </div>
                <div className="flex gap-2">
                  <NativeSelect value={generationHour} onChange={(event) => setHour(event.target.value)} className="w-full">
                    {Array.from({ length: 24 }, (_, value) => (
                      <option key={value} value={String(value)}>{pad(value)}</option>
                    ))}
                  </NativeSelect>
                  <NativeSelect value={generationMinute} onChange={(event) => setMinute(event.target.value)} className="w-full">
                    {minuteOptions.map((value) => (
                      <option key={value} value={String(value)}>{pad(value)}</option>
                    ))}
                  </NativeSelect>
                </div>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="timezone">Timezone</Label>
                <NativeSelect id="timezone" value={selectedTimezone} onChange={(event) => setTimezone(event.target.value)} className="w-full">
                  {[selectedTimezone, ...TIMEZONES.filter((item) => item !== selectedTimezone)].map((item) => (
                    <option key={item} value={item}>{item}</option>
                  ))}
                </NativeSelect>
              </div>
              <div className="grid gap-2">
                <Label>Publishing mode</Label>
                <div className="rounded-lg border border-[#e7eef6] px-3 py-2 text-sm text-slate-600">Manual copy and API publish</div>
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm font-semibold text-[#10284a] dark:text-white">Default provider</div>
              <span className={cn("text-xs font-medium", providerConnected(activeProvider, credentials) ? "text-emerald-600" : "text-amber-600")}>
                {providerConnected(activeProvider, credentials) ? "Configured" : "Missing"}
              </span>
            </div>
            <div className="text-sm font-medium text-[#10284a]">{activeProviderLabel}</div>
            <div className="mt-3 flex flex-wrap gap-3 text-xs">
              <span className={credentials?.openrouterConfigured ? "text-emerald-600" : "text-amber-600"}>OpenRouter {credentials?.openrouterConfigured ? "configured" : "missing"}</span>
              <span className={credentials?.cheapinferenceConfigured ? "text-emerald-600" : "text-amber-600"}>CheapInference {credentials?.cheapinferenceConfigured ? "configured" : "missing"}</span>
              <span className={credentials?.telegramConfigured ? "text-emerald-600" : "text-amber-600"}>Telegram {credentials?.telegramConfigured ? "configured" : "missing"}</span>
            </div>
          </section>

          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 text-sm font-semibold text-[#10284a] dark:text-white">General</div>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-2"><dt className="text-muted-foreground">App name</dt><dd className="font-medium">{selectedAppName}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Daily posts</dt><dd className="font-medium">1</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Quality minimum</dt><dd className="font-medium">{selectedQuality}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Revision attempts</dt><dd className="font-medium">{selectedRevisions}</dd></div>
            </dl>
          </section>

          <div className="flex gap-2">
            <Button variant="outline" className="h-10 flex-1 rounded-full" disabled={action.pending !== null} onClick={resetDefaults}>
              Reset to Default
            </Button>
            <Button className="h-10 flex-1 rounded-full bg-[#10284a] text-white hover:bg-[#0c1f3b]" disabled={action.pending !== null} onClick={saveChanges}>
              {action.pending === "save" ? "Saving…" : "Save Changes"}
            </Button>
          </div>
        </aside>
      </div>

      <Dialog open={Boolean(editRole)} onOpenChange={(open) => !open && setEditRole(null)}>
        <DialogContent className="sm:max-w-md">
          <form className="grid gap-4" onSubmit={saveModel}>
            <DialogHeader>
              <DialogTitle>Edit model</DialogTitle>
              <DialogDescription>Set the model used for this desk agent.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor="modelRole">Role</Label>
              <NativeSelect
                id="modelRole"
                value={editRole ?? "professional-desk"}
                onChange={(event) => {
                  const role = event.target.value;
                  setEditRole(role);
                  setEditModel(
                    role === "fallbackModel"
                      ? settings?.llm?.fallbackModel ?? ""
                      : settings?.llm?.agentModels?.[role] ?? DESK_AGENTS.find((agent) => agent.key === role)?.defaultModel ?? "",
                  );
                }}
                className="w-full"
              >
                {MODEL_ROWS.map((row) => (
                  <option key={row.role} value={row.role}>{row.purpose}</option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="modelName">Model</Label>
              <NativeSelect id="modelName" value={editModel} onChange={(event) => setEditModel(event.target.value)} className="w-full">
                <option value="">Select a model</option>
                {(editModel && !catalog.some((item) => item.id === editModel) ? [{ id: editModel, name: editModel }, ...catalog] : catalog).map((item) => (
                  <option key={item.id} value={item.id}>{item.name === item.id ? item.id : `${item.name} (${item.id})`}</option>
                ))}
              </NativeSelect>
            </div>
            <DialogFooter>
              <Button type="submit" disabled={action.pending !== null}>{action.pending === "model" ? "Saving…" : "Save model"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={pillarOpen} onOpenChange={(open) => { setPillarOpen(open); if (!open) setEditPillar(null); }}>
        <DialogContent className="sm:max-w-md">
          <form key={editPillar?.key ?? "new"} className="grid gap-4" onSubmit={savePillar}>
            <DialogHeader>
              <DialogTitle>{editPillar ? "Edit pillar" : "Add pillar"}</DialogTitle>
              <DialogDescription>Pillars guide topic discovery and content generation.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor="pillarName">Name</Label>
              <Input id="pillarName" name="name" required defaultValue={editPillar?.name ?? ""} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="pillarDescription">Description</Label>
              <Textarea id="pillarDescription" name="description" required minLength={8} defaultValue={editPillar?.description ?? ""} />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={action.pending !== null}>{action.pending === "pillar" ? "Saving…" : editPillar ? "Save pillar" : "Add pillar"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
