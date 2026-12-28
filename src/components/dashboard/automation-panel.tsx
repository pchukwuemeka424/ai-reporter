"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatInTimeZone } from "date-fns-tz";
import { Play } from "lucide-react";
import { apiGet, apiSend } from "@/lib/api/client";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { ErrorNote, LoadingNote } from "@/components/ui/feedback";
import type { AutomationSettings, ScheduleKey } from "@/lib/automation/config";
import { LLM_PROVIDERS, LLM_PROVIDER_LABELS, type LlmModelOption } from "@/lib/llm/types";

interface AutomationPayload {
  settings: AutomationSettings;
  schedules: Array<{
    key: ScheduleKey;
    label: string;
    enabled: boolean;
    time: string;
    cron: string;
    nextRun: string | null;
    last: { id: string; status: string; result: string | null; error: string | null; at: string } | null;
  }>;
  recipients: string[];
  spent: number;
  workerOnline: boolean;
  deliveries: Array<{
    id: string;
    kind: string;
    title: string;
    recipient: string;
    status: string;
    attempts: number;
    error: string | null;
    at: string;
  }>;
  newsletters: Array<{
    id: string;
    title: string;
    date: string;
    stories: Array<{ title: string; summary: string; whyItMatters: string; url: string; publisher: string }>;
    model?: string;
    costUsd?: number;
    sentAt: string | null;
  }>;
}

function when(value: string | null | undefined, timezone: string) {
  if (!value) return "—";
  return formatInTimeZone(new Date(value), timezone, "d MMM, HH:mm");
}

export function AutomationPanel() {
  const { clientId } = useClient();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["automation", clientId],
    enabled: Boolean(clientId),
    queryFn: () => apiGet<AutomationPayload>(withClientId("/api/automation", clientId)),
  });
  const [draft, setDraft] = useState<Partial<AutomationSettings>>({});
  const [error, setError] = useState<Error | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const data = query.data;
  const settings = data ? { ...data.settings, ...draft } : null;
  const provider = settings?.newsletterProvider;
  const models = useQuery({
    queryKey: ["llm-models", "newsletter", provider],
    enabled: Boolean(provider),
    queryFn: () => apiGet<LlmModelOption[]>(`/api/automation/models?provider=${encodeURIComponent(provider!)}`),
  });

  if (!clientId) return null;
  if (query.isPending) return <LoadingNote label="Loading automation…" />;
  if (!data || !settings) return <ErrorNote error={query.error} />;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["automation"] });

  async function perform(name: string, action: () => Promise<void>) {
    setBusy(name);
    setError(null);
    setNotice("");
    try {
      await action();
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error("Request failed"));
    } finally {
      setBusy(null);
    }
  }

  const saveSchedule = (key: ScheduleKey, enabled: boolean, time: string) =>
    perform(key, async () => {
      await apiSend(withClientId("/api/automation", clientId), "PATCH", {
        schedules: { [key]: { enabled, time } },
      });
      setNotice("Schedule saved");
    });

  const saveSettings = () =>
    perform("settings", async () => {
      const patch = { ...draft };
      if (patch.newsletterProvider && !patch.newsletterModel) {
        patch.newsletterModel = models.data?.[0]?.id;
      }
      await apiSend(withClientId("/api/automation", clientId), "PATCH", patch);
      setDraft({});
      setNotice("Automation settings saved");
    });

  const timezones = [...new Set([settings.timezone, "Europe/London", "UTC", ...Intl.supportedValuesOf("timeZone")])];

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Automation schedules</CardTitle>
          <CardDescription>
            {settings.enabled ? "Automation is running." : "Automation is stopped."} Times use {settings.timezone}.
            {" "}Worker: {data.workerOnline ? "online" : "offline"}. Automated spending today: ${data.spent.toFixed(4)} of ${settings.dailyBudgetUsd.toFixed(2)}.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <ErrorNote error={error ?? query.error} />
          {notice && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{notice}</p>}
          <div className="divide-y">
            {data.schedules.map((schedule) => (
              <ScheduleRow
                key={`${schedule.key}:${schedule.time}:${schedule.enabled}`}
                schedule={schedule}
                timezone={settings.timezone}
                disabled={busy !== null}
                canRun={settings.enabled}
                onSave={(enabled, time) => saveSchedule(schedule.key, enabled, time)}
                onRun={() =>
                  perform(schedule.key, async () => {
                    const result = await apiSend<{ message: string }>(
                      withClientId("/api/automation", clientId),
                      "POST",
                      { kind: schedule.key },
                    );
                    setNotice(result.message);
                  })
                }
              />
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Delivery and cost settings</CardTitle>
          <CardDescription>Choose the timezone, Telegram recipient, newsletter model, and daily spending limit.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <label className="space-y-1 text-sm">
              <span>Timezone</span>
              <NativeSelect
                className="w-full"
                value={settings.timezone}
                onChange={(event) => setDraft((current) => ({ ...current, timezone: event.target.value }))}
              >
                {timezones.map((zone) => <option key={zone} value={zone}>{zone}</option>)}
              </NativeSelect>
            </label>
            <label className="space-y-1 text-sm">
              <span>Telegram recipient</span>
              <NativeSelect
                className="w-full"
                value={settings.telegramRecipient}
                onChange={(event) => setDraft((current) => ({ ...current, telegramRecipient: event.target.value }))}
              >
                <option value="">Primary authorized user{data.recipients[0] ? ` (${data.recipients[0]})` : ""}</option>
                {data.recipients.map((id) => <option key={id} value={id}>{id}</option>)}
              </NativeSelect>
            </label>
            <label className="space-y-1 text-sm">
              <span>Daily spending limit (USD)</span>
              <Input
                type="number"
                min={0}
                max={1000}
                step="0.1"
                value={Number.isFinite(settings.dailyBudgetUsd) ? settings.dailyBudgetUsd : ""}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    dailyBudgetUsd: event.target.value === "" ? Number.NaN : Number(event.target.value),
                  }))
                }
              />
            </label>
            <label className="space-y-1 text-sm">
              <span>Newsletter provider</span>
              <NativeSelect
                className="w-full"
                value={settings.newsletterProvider}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    newsletterProvider: event.target.value as AutomationSettings["newsletterProvider"],
                    newsletterModel: "",
                  }))
                }
              >
                {LLM_PROVIDERS.map((item) => <option key={item} value={item}>{LLM_PROVIDER_LABELS[item]}</option>)}
              </NativeSelect>
            </label>
            <label className="space-y-1 text-sm">
              <span>Low-cost newsletter model</span>
              <NativeSelect
                className="w-full"
                value={settings.newsletterModel || models.data?.[0]?.id || ""}
                onChange={(event) => setDraft((current) => ({ ...current, newsletterModel: event.target.value }))}
              >
                {settings.newsletterModel && !models.data?.some((model) => model.id === settings.newsletterModel) && (
                  <option value={settings.newsletterModel}>{settings.newsletterModel}</option>
                )}
                {(models.data ?? []).map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.name}
                    {model.inputPerMillion !== undefined && model.outputPerMillion !== undefined
                      ? ` — $${model.inputPerMillion} / $${model.outputPerMillion} per 1M tokens`
                      : ""}
                  </option>
                ))}
              </NativeSelect>
            </label>
          </div>
          <p className="mt-4 text-sm text-muted-foreground">
            Set overall and individual agent limits, or add model prices, on{" "}
            <a href="/dashboard/costs" className="underline">Cost Limits</a>.
          </p>
          <div className="mt-4 flex gap-2">
            <Button
              type="button"
              disabled={busy !== null || Object.keys(draft).length === 0 || !Number.isFinite(settings.dailyBudgetUsd)}
              onClick={() => void saveSettings()}
            >
              Save settings
            </Button>
            {Object.keys(draft).length > 0 && (
              <Button type="button" variant="outline" onClick={() => setDraft({})}>Discard changes</Button>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Telegram delivery history</CardTitle>
          </CardHeader>
          <CardContent>
            {data.deliveries.length === 0 ? (
              <p className="text-sm text-muted-foreground">No automated deliveries yet.</p>
            ) : (
              <ul className="max-h-[480px] divide-y overflow-y-auto">
                {data.deliveries.map((delivery) => (
                  <li key={delivery.id} className="py-2 text-sm">
                    <div className="flex items-start justify-between gap-3">
                      <span className="min-w-0 break-words font-medium">{delivery.title}</span>
                      <span className={`shrink-0 capitalize ${delivery.status === "failed" ? "text-red-600" : "text-muted-foreground"}`}>
                        {delivery.status}
                      </span>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {when(delivery.at, settings.timezone)} · {delivery.recipient} · {delivery.attempts} attempt{delivery.attempts === 1 ? "" : "s"}
                    </div>
                    {delivery.error && <p className="mt-1 text-xs text-red-600">{delivery.error}</p>}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Research newsletters</CardTitle>
          </CardHeader>
          <CardContent className="max-h-[480px] space-y-3 overflow-y-auto">
            {data.newsletters.length === 0 ? (
              <p className="text-sm text-muted-foreground">No newsletters yet.</p>
            ) : (
              data.newsletters.map((newsletter, index) => (
                <details key={newsletter.id} open={index === 0} className="rounded-lg border p-3">
                  <summary className="cursor-pointer text-sm font-medium">{newsletter.title}</summary>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {newsletter.model} · ${(newsletter.costUsd ?? 0).toFixed(4)} · {newsletter.sentAt ? "Sent to Telegram" : "Awaiting delivery"}
                  </p>
                  <ol className="mt-3 space-y-3">
                    {newsletter.stories.map((story) => (
                      <li key={story.url} className="text-sm">
                        <p className="font-medium">{story.title}</p>
                        <p className="text-muted-foreground">{story.summary}</p>
                        <p className="mt-1">{story.whyItMatters}</p>
                        <a href={story.url} target="_blank" rel="noreferrer" className="text-xs text-blue-600 underline dark:text-blue-400">
                          {story.publisher}
                        </a>
                      </li>
                    ))}
                  </ol>
                </details>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function ScheduleRow({
  schedule,
  timezone,
  disabled,
  canRun,
  onSave,
  onRun,
}: {
  schedule: AutomationPayload["schedules"][number];
  timezone: string;
  disabled: boolean;
  canRun: boolean;
  onSave: (enabled: boolean, time: string) => void;
  onRun: () => void;
}) {
  const [time, setTime] = useState(schedule.time);
  return (
    <div className="flex flex-col gap-3 py-3 md:flex-row md:items-center md:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <Switch
          className="mt-0.5"
          checked={schedule.enabled}
          disabled={disabled}
          aria-label={`Enable ${schedule.label}`}
          onCheckedChange={(checked) => onSave(checked, schedule.time)}
        />
        <div className="min-w-0">
          <p className="text-sm font-medium">{schedule.label}</p>
          <p className="text-xs text-muted-foreground">
            {schedule.key === "research" ? "Every 4 hours · " : "Daily · "}
            Next: {when(schedule.nextRun, timezone)}
          </p>
          {schedule.last && (
            <p className={`break-words text-xs ${schedule.last.status === "failed" ? "text-red-600" : "text-muted-foreground"}`}>
              Last: {schedule.last.status}
              {schedule.last.error ? ` — ${schedule.last.error}` : schedule.last.result ? ` — ${schedule.last.result}` : ""}
              {" "}({when(schedule.last.at, timezone)})
            </p>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Input
          type="time"
          aria-label={`${schedule.label} time`}
          className="w-28"
          value={time}
          disabled={disabled}
          onChange={(event) => setTime(event.target.value)}
        />
        {time !== schedule.time && (
          <Button type="button" size="sm" disabled={disabled || !time} onClick={() => onSave(schedule.enabled, time)}>
            Save
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" disabled={disabled || !canRun} onClick={onRun}>
          <Play className="size-3.5" /> Run now
        </Button>
      </div>
    </div>
  );
}
