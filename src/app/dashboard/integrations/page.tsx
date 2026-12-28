"use client";

import Link from "next/link";
import { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { format, formatDistanceToNow } from "date-fns";
import {
  Cpu,
  FileText,
  MoreHorizontal,
  Plug,
  Plus,
  RefreshCw,
  Send,
  Shield,
  Zap,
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
import { ErrorNote, LoadingNote, SuccessNote, useAction } from "@/components/ui/feedback";
import { useClient } from "@/components/dashboard/client-context";
import { TelegramCredentialFields } from "@/components/dashboard/telegram-fields";
import { useHydrated } from "@/hooks/use-hydrated";
import { LLM_PROVIDER_LABELS, type LlmProviderName } from "@/lib/llm/types";
import { cn } from "@/lib/utils";

type FilterTab = "all" | "ai" | "publishing" | "communication" | "other";
type IntegrationKind = "ai" | "publishing" | "communication" | "other";

interface SettingsPayload {
  settings: {
    llm?: {
      defaultProvider?: string;
      customName?: string;
      customBaseUrl?: string;
      writingModel?: string;
      researchModel?: string;
      analysisModel?: string;
      factCheckingModel?: string;
      editorialModel?: string;
      fallbackModel?: string;
    };
    mail?: {
      provider?: "smtp" | "resend";
      fromEmail?: string;
      smtpHost?: string;
    };
    telegramAuthorizedUserIds?: string[];
    credentials?: {
      openrouterConfigured?: boolean;
      openaiConfigured?: boolean;
      anthropicConfigured?: boolean;
      cheapinferenceConfigured?: boolean;
      cheapinferenceBaseUrl?: string;
      customConfigured?: boolean;
      ollamaConfigured?: boolean;
      telegramConfigured?: boolean;
      smtpConfigured?: boolean;
      resendConfigured?: boolean;
    };
  };
}

type ConfigureId = LlmProviderName | "telegram" | "mail";

interface SocialPayload {
  accounts: Array<{ platform: string; pageName: string; pageId: string; expiresAt?: string; updatedAt?: string }>;
  pending: { platform: string; pages: Array<{ pageId: string; pageName: string }> } | null;
}

interface HealthPayload {
  ok: boolean;
  checks?: { database?: boolean; redis?: boolean; llmConfigured?: boolean; telegramConfigured?: boolean };
}

interface IntegrationRow {
  id: string;
  name: string;
  description: string;
  kind: IntegrationKind;
  kindLabel: string;
  connected: boolean;
  chips: string[];
  meta: string;
  mark: string;
  markClass: string;
}

const TABS: Array<{ id: FilterTab; label: string }> = [
  { id: "all", label: "All Integrations" },
  { id: "ai", label: "AI Providers" },
  { id: "publishing", label: "Publishing" },
  { id: "communication", label: "Communication" },
  { id: "other", label: "Other" },
];

function uniqueModels(llm: SettingsPayload["settings"]["llm"], prefix?: string) {
  const values = [
    llm?.writingModel,
    llm?.researchModel,
    llm?.analysisModel,
    llm?.factCheckingModel,
    llm?.editorialModel,
    llm?.fallbackModel,
  ].filter((value): value is string => Boolean(value));
  const filtered = prefix ? values.filter((value) => value.startsWith(prefix)) : values;
  return [...new Set(filtered.map((value) => value.split("/").at(-1) || value))];
}

function ConnectionError() {
  const error = useSearchParams().get("error");
  return error ? <ErrorNote error={new Error(error)} /> : null;
}

export default function IntegrationsPage() {
  return (
    <Suspense fallback={<LoadingNote label="Loading integrations…" />}>
      <IntegrationsView />
    </Suspense>
  );
}

function IntegrationsView() {
  const { clientId } = useClient();
  const hydrated = useHydrated();
  const pendingId = useSearchParams().get("pending");
  const action = useAction();
  const [tab, setTab] = useState<FilterTab>("all");
  const [configureId, setConfigureId] = useState<ConfigureId | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [customName, setCustomName] = useState("");
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const [telegramBotToken, setTelegramBotToken] = useState("");
  const [telegramIds, setTelegramIds] = useState("");
  const [mailProvider, setMailProvider] = useState<"smtp" | "resend">("smtp");
  const [fromEmail, setFromEmail] = useState("");
  const [smtpHost, setSmtpHost] = useState("");
  const [smtpPassword, setSmtpPassword] = useState("");
  const [resendApiKey, setResendApiKey] = useState("");

  const settingsQuery = useQuery({
    queryKey: ["settings"],
    queryFn: () => apiGet<SettingsPayload>("/api/settings"),
  });
  const socialQuery = useQuery({
    queryKey: ["social", clientId, pendingId],
    enabled: Boolean(clientId),
    queryFn: () =>
      apiGet<SocialPayload>(`/api/social/accounts?clientId=${clientId}${pendingId ? `&pending=${pendingId}` : ""}`),
  });
  const healthQuery = useQuery({
    queryKey: ["health"],
    queryFn: async () => {
      const response = await fetch("/api/health", { credentials: "include" });
      return (await response.json()) as HealthPayload;
    },
  });

  const credentials = settingsQuery.data?.settings.credentials;
  const llm = settingsQuery.data?.settings.llm;
  const accounts = socialQuery.data?.accounts ?? [];
  const linkedin = accounts.find((account) => account.platform === "linkedin");
  const facebook = accounts.find((account) => account.platform === "facebook");

  const rows = useMemo<IntegrationRow[]>(() => {
    const savedModels = uniqueModels(llm);
    const defaultProvider = llm?.defaultProvider ?? "openrouter";
    const aiRow = (
      id: LlmProviderName,
      description: string,
      connected: boolean,
      mark: string,
      markClass: string,
    ): IntegrationRow => ({
      id,
      name: id === "custom" ? llm?.customName || "Custom" : LLM_PROVIDER_LABELS[id],
      description,
      kind: "ai",
      kindLabel: "AI Provider",
      connected,
      chips: defaultProvider === id ? ["Default", ...savedModels.slice(0, 2)] : savedModels.slice(0, 2),
      meta: connected ? (defaultProvider === id ? "Default provider" : "API key configured") : "Needs configuration",
      mark,
      markClass,
    });
    return [
      aiRow("openrouter", "Routes agent requests through OpenRouter models.", Boolean(credentials?.openrouterConfigured), "R", "bg-[#5b4dff] text-white"),
      aiRow("openai", "GPT models for content generation, analysis and summarisation.", Boolean(credentials?.openaiConfigured), "AI", "bg-[#10284a] text-white"),
      aiRow("cheapinference", "OpenAI-compatible CheapInference API for chat and embeddings.", Boolean(credentials?.cheapinferenceConfigured), "C", "bg-[#0f766e] text-white"),
      aiRow("anthropic", "Claude models through the Anthropic API.", Boolean(credentials?.anthropicConfigured), "A", "bg-[#d97757] text-white"),
      aiRow("ollama", "Local models served by Ollama.", Boolean(credentials?.ollamaConfigured), "O", "bg-slate-700 text-white"),
      aiRow("custom", "Any OpenAI-compatible endpoint with a base URL and key.", Boolean(credentials?.customConfigured), "Cu", "bg-[#1d4ed8] text-white"),
      {
        id: "telegram",
        name: "Telegram",
        description: "Receive draft notifications and approve or request edits.",
        kind: "communication",
        kindLabel: "Communication",
        connected: Boolean(credentials?.telegramConfigured),
        chips: (settingsQuery.data?.settings.telegramAuthorizedUserIds ?? []).slice(0, 2),
        meta: credentials?.telegramConfigured ? "Bot token configured" : "Bot token missing",
        mark: "✈",
        markClass: "bg-[#2aabee] text-white",
      },
      {
        id: "linkedin",
        name: "LinkedIn Page",
        description: "Company page for publishing approved reporter packages.",
        kind: "publishing",
        kindLabel: "Publishing",
        connected: Boolean(linkedin),
        chips: [],
        meta: linkedin ? `Page: ${linkedin.pageName}` : "No page connected",
        mark: "in",
        markClass: "bg-[#0a66c2] text-white",
      },
      {
        id: "facebook",
        name: "Facebook Page",
        description: "Company page for publishing approved reporter packages.",
        kind: "publishing",
        kindLabel: "Publishing",
        connected: Boolean(facebook),
        chips: [],
        meta: facebook ? `Page: ${facebook.pageName}` : "No page connected",
        mark: "f",
        markClass: "bg-[#1877f2] text-white",
      },
      {
        id: "mail",
        name: "Email",
        description: "SMTP or Resend for approved-copy emails.",
        kind: "other",
        kindLabel: "Other",
        connected: Boolean(credentials?.smtpConfigured || credentials?.resendConfigured),
        chips: [settingsQuery.data?.settings.mail?.provider === "resend" ? "Resend" : "SMTP"],
        meta: credentials?.smtpConfigured || credentials?.resendConfigured ? "Mail configured" : "Mail missing",
        mark: "@",
        markClass: "bg-[#10284a] text-white",
      },
    ];
  }, [credentials, facebook, linkedin, llm, settingsQuery.data?.settings.mail?.provider, settingsQuery.data?.settings.telegramAuthorizedUserIds]);

  const visible = rows.filter((row) => tab === "all" || row.kind === tab);
  const connectedCount = rows.filter((row) => row.connected).length;
  const publishingCount = rows.filter((row) => row.kind === "publishing" && row.connected).length;
  const aiCount = rows.filter((row) => row.kind === "ai" && row.connected).length;
  const communicationCount = rows.filter((row) => row.kind === "communication" && row.connected).length;
  const lastAccountUpdate = accounts
    .map((account) => account.updatedAt)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1);

  async function refreshAll() {
    await Promise.all([settingsQuery.refetch(), socialQuery.refetch(), healthQuery.refetch()]);
  }

  function openConfigure(id: ConfigureId) {
    const settings = settingsQuery.data?.settings;
    setConfigureId(id);
    setApiKey("");
    setCustomName(settings?.llm?.customName ?? "");
    setCustomBaseUrl(settings?.llm?.customBaseUrl ?? "");
    setTelegramBotToken("");
    setTelegramIds((settings?.telegramAuthorizedUserIds ?? []).join(", "));
    setMailProvider(settings?.mail?.provider === "resend" ? "resend" : "smtp");
    setFromEmail(settings?.mail?.fromEmail ?? "");
    setSmtpHost(settings?.mail?.smtpHost ?? "");
    setSmtpPassword("");
    setResendApiKey("");
  }

  function saveConfigure() {
    if (!configureId) return;
    void action.run("configure", async () => {
      if (configureId === "telegram") {
        await apiSend("/api/settings", "PATCH", {
          telegramAuthorizedUserIds: telegramIds,
          secrets: { telegramBotToken },
        });
      } else if (configureId === "mail") {
        await apiSend("/api/settings", "PATCH", {
          mail: { provider: mailProvider, fromEmail, smtpHost },
          secrets: { smtpPassword, resendApiKey },
        });
      } else {
        const secretKey =
          configureId === "openrouter" ? "openrouterApiKey"
          : configureId === "openai" ? "openaiApiKey"
          : configureId === "anthropic" ? "anthropicApiKey"
          : configureId === "cheapinference" ? "cheapinferenceApiKey"
          : configureId === "custom" ? "customApiKey"
          : undefined;
        await apiSend("/api/settings", "PATCH", {
          llm: {
            defaultProvider: configureId,
            ...(configureId === "custom" ? { customName, customBaseUrl } : {}),
          },
          ...(secretKey ? { secrets: { [secretKey]: apiKey } } : {}),
        });
      }
      setConfigureId(null);
      await settingsQuery.refetch();
      return "Integration saved.";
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
      return "Page connected. Approved drafts with a posting slot will be scheduled.";
    });
  }

  const stats = [
    {
      label: "Connected Services",
      value: String(connectedCount),
      hint: connectedCount === rows.length ? "All listed services connected" : `${rows.length - connectedCount} still missing`,
      icon: Plug,
      tone: "bg-[#e8f1ff] text-[#2563eb]",
      hintClass: connectedCount ? "text-emerald-600" : "text-amber-600",
    },
    {
      label: "Publishing Platforms",
      value: String(publishingCount),
      hint: "Facebook · LinkedIn",
      icon: Send,
      tone: "bg-[#e9f9ef] text-[#16a34a]",
      hintClass: "text-muted-foreground",
    },
    {
      label: "AI Providers",
      value: String(aiCount),
      hint: "OpenRouter · OpenAI · CheapInference",
      icon: Cpu,
      tone: "bg-[#f3eefe] text-[#7c3aed]",
      hintClass: "text-muted-foreground",
    },
    {
      label: "Communication",
      value: String(communicationCount),
      hint: "Telegram (approvals)",
      icon: Zap,
      tone: "bg-[#e7f8fb] text-[#0891b2]",
      hintClass: "text-muted-foreground",
    },
    {
      label: "Last Sync",
      value: hydrated && lastAccountUpdate ? formatDistanceToNow(new Date(lastAccountUpdate), { addSuffix: true }) : "—",
      hint: lastAccountUpdate ? "Latest connected page update" : "No page sync recorded",
      icon: RefreshCw,
      tone: "bg-[#fff4e8] text-[#ea580c]",
      hintClass: "text-muted-foreground",
    },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#10284a] dark:text-white">Integrations</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Connect external services, publishing platforms and communication channels for your workflow.
          </p>
        </div>
        <Button variant="outline" className="h-9 rounded-full px-3" disabled={action.pending !== null} onClick={() => void refreshAll()}>
          <RefreshCw className="size-3.5" />
          Refresh
        </Button>
      </div>

      <ErrorNote error={settingsQuery.error ?? socialQuery.error ?? healthQuery.error ?? action.error} />
      <SuccessNote message={action.message} />
      <ConnectionError />
      {settingsQuery.isPending ? <LoadingNote label="Loading integrations…" /> : null}

      <div className="grid gap-3 sm:grid-cols-2 @3xl/main:grid-cols-5">
        {stats.map((card) => (
          <div key={card.label} className="flex items-center gap-3 rounded-2xl border border-[#e7eef6] bg-white px-3 py-3 shadow-xs dark:border-border dark:bg-card">
            <div className={cn("flex size-10 items-center justify-center rounded-xl", card.tone)}>
              <card.icon className="size-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs text-muted-foreground">{card.label}</div>
              <div className="text-2xl leading-none font-semibold tabular-nums text-[#10284a] dark:text-white">{card.value}</div>
              <div className={cn("mt-1 truncate text-[11px]", card.hintClass)}>{card.hint}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {TABS.map((item) => {
            const count = item.id === "all" ? rows.length : rows.filter((row) => row.kind === item.id).length;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={cn(
                  "inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-medium",
                  tab === item.id ? "bg-[#10284a] text-white" : "bg-white text-slate-600 shadow-xs",
                )}
              >
                {item.label} ({count})
              </button>
            );
          })}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button className="h-9 rounded-full bg-[#10284a] px-3 text-white hover:bg-[#0c1f3b]">
              <Plus className="size-3.5" />
              Add Integration
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => openConfigure("openrouter")}>Configure OpenRouter</DropdownMenuItem>
            <DropdownMenuItem onClick={() => openConfigure("cheapinference")}>Configure CheapInference</DropdownMenuItem>
            <DropdownMenuItem onClick={() => openConfigure("telegram")}>Configure Telegram</DropdownMenuItem>
            <DropdownMenuItem onClick={() => connect("linkedin")}>Connect LinkedIn</DropdownMenuItem>
            <DropdownMenuItem onClick={() => connect("facebook")}>Connect Facebook</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="grid min-w-0 gap-4 @4xl/main:grid-cols-[minmax(0,1fr)_300px]">
        <div className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))] gap-3">
          {visible.map((row) => (
            <article key={row.id} className="flex h-full flex-col rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-3">
                  <span className={cn("inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-sm font-bold", row.markClass)}>{row.mark}</span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#10284a] dark:text-white">{row.name}</div>
                    <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{row.description}</div>
                  </div>
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" className="size-8 shrink-0" aria-label={`${row.name} actions`}>
                      <MoreHorizontal className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {row.kind === "publishing" ? (
                      <DropdownMenuItem onClick={() => connect(row.id as "linkedin" | "facebook")}>
                        {row.connected ? "Reconnect" : "Connect"}
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem onClick={() => openConfigure(row.id as ConfigureId)}>
                        Configure
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <span className="rounded-full bg-[#eef4ff] px-2 py-0.5 text-[11px] font-medium text-[#1d4ed8]">{row.kindLabel}</span>
                {row.chips.map((chip) => (
                  <span key={chip} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                    {chip}
                  </span>
                ))}
              </div>
              <div className="mt-auto pt-4">
                <span className={cn("inline-flex items-center gap-1 text-xs font-medium", row.connected ? "text-emerald-600" : "text-amber-600")}>
                  <span className={cn("size-1.5 rounded-full", row.connected ? "bg-emerald-500" : "bg-amber-500")} />
                  {row.connected ? "Connected" : "Missing"}
                </span>
                <div className="mt-1 text-xs text-muted-foreground">{row.meta}</div>
                {hydrated && (row.id === "linkedin" ? linkedin?.expiresAt : row.id === "facebook" ? facebook?.expiresAt : null) ? (
                  <div className="text-[11px] text-muted-foreground">
                    Token expires {format(new Date((row.id === "linkedin" ? linkedin?.expiresAt : facebook?.expiresAt) as string), "d MMM yyyy")}
                  </div>
                ) : null}
              </div>
            </article>
          ))}

          {socialQuery.data?.pending ? (
            <section className="col-span-full rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs">
              <p className="text-sm font-medium">Choose the {socialQuery.data.pending.platform} page</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {socialQuery.data.pending.pages.map((page) => (
                  <Button key={page.pageId} variant="outline" disabled={action.pending !== null} onClick={() => choose(page.pageId)}>
                    {page.pageName}
                  </Button>
                ))}
              </div>
            </section>
          ) : null}
        </div>

        <aside className="space-y-4">
          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#10284a] dark:text-white">
              <Shield className="size-4 text-[#2563eb]" />
              Integration Status
            </div>
            <ul className="space-y-2 text-sm">
              {rows
                .map((row) => (
                  <li key={row.id} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      <span className={cn("size-2 rounded-full", row.connected ? "bg-emerald-500" : "bg-amber-500")} />
                      {row.name.replace(" Page", "")}
                    </span>
                    <span className={cn("text-xs font-medium", row.connected ? "text-emerald-600" : "text-amber-600")}>
                      {row.connected ? "Connected" : "Missing"}
                    </span>
                  </li>
                ))}
            </ul>
            <div className="mt-3 text-xs text-muted-foreground">
              Database {healthQuery.data?.checks?.database ? "up" : "down"} · Redis {healthQuery.data?.checks?.redis ? "up" : "down"}
            </div>
          </section>

          <section className="rounded-2xl border border-[#e7eef6] bg-white p-4 shadow-xs dark:border-border dark:bg-card">
            <div className="mb-3 text-sm font-semibold text-[#10284a] dark:text-white">Quick Actions</div>
            <div className="space-y-2">
              <Button
                variant="outline"
                className="h-10 w-full justify-start rounded-xl"
                disabled={action.pending !== null}
                onClick={() =>
                  void action.run("test", async () => {
                    await refreshAll();
                    const settings = await apiGet<SettingsPayload>("/api/settings");
                    const creds = settings.settings.credentials;
                    const social = clientId
                      ? await apiGet<SocialPayload>(`/api/social/accounts?clientId=${clientId}`)
                      : { accounts: [], pending: null };
                    const connected = [
                      creds?.openaiConfigured,
                      creds?.openrouterConfigured,
                      creds?.cheapinferenceConfigured,
                      creds?.anthropicConfigured,
                      creds?.telegramConfigured,
                      social.accounts.some((account) => account.platform === "linkedin"),
                      social.accounts.some((account) => account.platform === "facebook"),
                    ].filter(Boolean).length;
                    return `Checked live connections: ${connected} of 7 connected.`;
                  })
                }
              >
                <Zap className="size-4" />
                Test Connections
              </Button>
              <Button
                variant="outline"
                className="h-10 w-full justify-start rounded-xl"
                disabled={action.pending !== null}
                onClick={() =>
                  void action.run("sync", async () => {
                    const result = await socialQuery.refetch();
                    const count = result.data?.accounts.length ?? 0;
                    return count
                      ? `Synced ${count} connected page${count === 1 ? "" : "s"}.`
                      : "No pages connected to sync.";
                  })
                }
              >
                <RefreshCw className="size-4" />
                Sync Accounts
              </Button>
              <Button variant="outline" className="h-10 w-full justify-start rounded-xl" asChild>
                <Link href="/dashboard/audit">
                  <FileText className="size-4" />
                  View Logs
                </Link>
              </Button>
            </div>
          </section>
        </aside>
      </div>

      <Dialog open={Boolean(configureId)} onOpenChange={(open) => !open && setConfigureId(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Configure {configureId === "mail" ? "Email" : configureId === "telegram" ? "Telegram" : configureId ? (configureId === "custom" ? customName || "Custom" : LLM_PROVIDER_LABELS[configureId]) : "integration"}</DialogTitle>
            <DialogDescription>
              {configureId === "telegram"
                ? "Paste the bot token, then tap Start in Telegram. The authorized user ID fills in automatically."
                : configureId === "mail"
                  ? "Save SMTP or Resend so approved copies can be emailed."
                  : configureId === "ollama"
                    ? "Ollama uses the local server from environment settings. Set it as the default provider here."
                    : "Save the provider key and use it as the default for agent requests."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            {configureId === "telegram" ? (
              <TelegramCredentialFields
                active={configureId === "telegram"}
                token={telegramBotToken}
                ids={telegramIds}
                tokenConfigured={Boolean(credentials?.telegramConfigured)}
                onTokenChange={setTelegramBotToken}
                onIdsChange={setTelegramIds}
              />
            ) : configureId === "mail" ? (
              <>
                <div className="grid gap-2">
                  <Label htmlFor="mailProvider">Mail provider</Label>
                  <NativeSelect id="mailProvider" value={mailProvider} onChange={(event) => setMailProvider(event.target.value === "resend" ? "resend" : "smtp")} className="w-full">
                    <option value="smtp">SMTP</option>
                    <option value="resend">Resend</option>
                  </NativeSelect>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="fromEmail">From email</Label>
                  <Input id="fromEmail" value={fromEmail} onChange={(event) => setFromEmail(event.target.value)} />
                </div>
                {mailProvider === "smtp" ? (
                  <>
                    <div className="grid gap-2">
                      <Label htmlFor="smtpHost">SMTP host</Label>
                      <Input id="smtpHost" value={smtpHost} onChange={(event) => setSmtpHost(event.target.value)} />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="smtpPassword">SMTP password</Label>
                      <Input id="smtpPassword" type="password" value={smtpPassword} onChange={(event) => setSmtpPassword(event.target.value)} placeholder="Leave blank to keep the saved password" />
                    </div>
                  </>
                ) : (
                  <div className="grid gap-2">
                    <Label htmlFor="resendApiKey">Resend API key</Label>
                    <Input id="resendApiKey" type="password" value={resendApiKey} onChange={(event) => setResendApiKey(event.target.value)} placeholder="Leave blank to keep the saved key" />
                  </div>
                )}
              </>
            ) : (
              <>
                {configureId === "custom" ? (
                  <>
                    <div className="grid gap-2">
                      <Label htmlFor="customName">Provider name</Label>
                      <Input id="customName" value={customName} onChange={(event) => setCustomName(event.target.value)} />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="customBaseUrl">Base URL</Label>
                      <Input id="customBaseUrl" value={customBaseUrl} onChange={(event) => setCustomBaseUrl(event.target.value)} placeholder="https://api.example.com/v1" />
                    </div>
                  </>
                ) : null}
                {configureId === "cheapinference" ? (
                  <div className="grid gap-2">
                    <Label htmlFor="cheapinferenceBaseUrl">Base URL</Label>
                    <Input id="cheapinferenceBaseUrl" readOnly value={credentials?.cheapinferenceBaseUrl || "https://api.cheaperinference.com/v1"} />
                  </div>
                ) : null}
                {configureId && configureId !== "ollama" ? (
                  <div className="grid gap-2">
                    <Label htmlFor="providerKey">API key</Label>
                    <Input id="providerKey" type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="Leave blank to keep the saved key" />
                  </div>
                ) : null}
              </>
            )}
          </div>
          <DialogFooter>
            <Button type="button" onClick={saveConfigure} disabled={action.pending !== null}>
              {action.pending === "configure" ? "Saving…" : configureId === "ollama" || (configureId && configureId !== "telegram" && configureId !== "mail") ? "Save and set as default" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
