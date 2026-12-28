"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { apiGet, apiSend } from "@/lib/api/client";
import { fallbackPolling } from "@/components/dashboard/live-context";
import { PageHeader } from "@/components/dashboard/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ErrorNote, LoadingNote, SuccessNote } from "@/components/ui/feedback";
import type { AgentCostLimit, CostOverview, CostPeriod, CostSettings } from "@/lib/llm/budget-config";

interface AgentDraft {
  limit: string;
  period: CostPeriod;
}

interface PriceDraft {
  id: string;
  model: string;
  input: string;
  output: string;
}

interface Draft {
  daily: string;
  monthly: string;
  automation: string;
  agents: Record<string, AgentDraft>;
  prices: PriceDraft[];
}

function toDraft(data: CostOverview): Draft {
  return {
    daily: data.settings.dailyLimitUsd === null ? "" : String(data.settings.dailyLimitUsd),
    monthly: data.settings.monthlyLimitUsd === null ? "" : String(data.settings.monthlyLimitUsd),
    automation: String(data.automationLimitUsd),
    agents: Object.fromEntries(
      data.agents.map((agent) => {
        const limit = data.settings.agentLimits[agent.key];
        return [agent.key, { limit: limit ? String(limit.limitUsd) : "", period: limit?.period ?? "daily" }];
      }),
    ),
    prices: data.settings.modelPrices.map((price, index) => ({
      id: `saved-${index}`,
      model: price.model,
      input: String(price.inputPerMillion),
      output: String(price.outputPerMillion),
    })),
  };
}

function usd(value: number): string {
  if (value === 0) return "$0.00";
  if (value < 0.01) return `$${value.toFixed(6)}`;
  return `$${value.toFixed(2)}`;
}

function parseAmount(value: string, label: string, max = 1_000_000): number {
  const number = Number(value);
  if (value.trim() === "" || !Number.isFinite(number) || number < 0 || number > max) {
    throw new Error(`${label} must be between $0 and $${max.toLocaleString("en-US")}.`);
  }
  return number;
}

function Usage({ label, spent, limit }: { label: string; spent: number; limit: number | null }) {
  const percent = limit === null ? 0 : limit === 0 ? 100 : Math.min(100, (spent / limit) * 100);
  return (
    <Card>
      <CardContent className="space-y-2">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="text-2xl font-semibold tabular-nums">{usd(spent)}</p>
        <p className="text-xs text-muted-foreground">
          {limit === null ? "No limit set" : `Limit: ${usd(limit)} · Remaining: ${usd(Math.max(0, limit - spent))}`}
        </p>
        {limit !== null && (
          <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <div
              className={percent >= 100 ? "h-full bg-red-500" : percent >= 80 ? "h-full bg-amber-500" : "h-full bg-blue-600"}
              style={{ width: `${percent}%` }}
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function CostsPage() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["costs"],
    queryFn: () => apiGet<CostOverview>("/api/costs"),
    refetchInterval: () => fallbackPolling(8000),
  });
  const [edits, setEdits] = useState<Draft | null>(null);
  const [bulk, setBulk] = useState("");
  const [bulkPeriod, setBulkPeriod] = useState<CostPeriod>("daily");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [notice, setNotice] = useState("");

  const data = query.data;
  if (!data) {
    return (
      <div className="flex flex-col gap-4 pt-4">
        <PageHeader title="Cost Limits" description="Set how much your AI agents can spend." />
        {query.error ? <ErrorNote error={query.error} /> : <LoadingNote label="Loading cost limits…" />}
      </div>
    );
  }

  const draft = edits ?? toDraft(data);

  function change(update: (current: Draft) => Draft) {
    setNotice("");
    setEdits((current) => update(current ?? toDraft(data!)));
  }

  function changeAgent(key: string, patch: Partial<AgentDraft>) {
    change((current) => ({
      ...current,
      agents: {
        ...current.agents,
        [key]: { ...(current.agents[key] ?? { limit: "", period: "daily" as const }), ...patch },
      },
    }));
  }

  function changePrice(id: string, patch: Partial<PriceDraft>) {
    change((current) => ({
      ...current,
      prices: current.prices.map((price) => (price.id === id ? { ...price, ...patch } : price)),
    }));
  }

  function applyToAll() {
    try {
      parseAmount(bulk, "Limit for each agent");
      change((current) => ({
        ...current,
        agents: Object.fromEntries(
          data!.agents.map((agent) => [agent.key, { limit: bulk, period: bulkPeriod }]),
        ),
      }));
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error("Enter a valid amount"));
    }
  }

  async function save() {
    setError(null);
    setNotice("");
    try {
      const agentLimits: Record<string, AgentCostLimit> = {};
      for (const agent of data!.agents) {
        const entry = draft.agents[agent.key];
        if (entry && entry.limit.trim() !== "") {
          agentLimits[agent.key] = {
            limitUsd: parseAmount(entry.limit, `${agent.label} limit`),
            period: entry.period,
          };
        }
      }

      const seen = new Set<string>();
      const modelPrices = draft.prices.map((price) => {
        const model = price.model.trim();
        if (!model) throw new Error("Enter a model name for each model price.");
        if (seen.has(model.toLowerCase())) throw new Error(`${model} has more than one price.`);
        seen.add(model.toLowerCase());
        return {
          model,
          inputPerMillion: parseAmount(price.input, `${model} input price`, 100_000),
          outputPerMillion: parseAmount(price.output, `${model} output price`, 100_000),
        };
      });

      const settings: CostSettings = {
        dailyLimitUsd: draft.daily.trim() === "" ? null : parseAmount(draft.daily, "Daily limit"),
        monthlyLimitUsd: draft.monthly.trim() === "" ? null : parseAmount(draft.monthly, "Monthly limit"),
        agentLimits,
        modelPrices,
      };
      const automationChanged = draft.automation !== String(data!.automationLimitUsd);
      const automationLimitUsd = parseAmount(draft.automation, "Daily automation limit", 1000);

      setSaving(true);
      const saved = await apiSend<CostOverview>("/api/costs", "PUT", {
        ...settings,
        ...(automationChanged ? { automationLimitUsd } : {}),
      });
      queryClient.setQueryData(["costs"], saved);
      void queryClient.invalidateQueries({ queryKey: ["automation"] });
      setEdits(null);
      setNotice("Cost limits saved");
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error("Could not save cost limits"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 pt-4 md:gap-6">
      <PageHeader
        title="Cost Limits"
        description={`Control spending across manual and automated AI calls. Periods reset at midnight in ${data.timezone}.`}
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Usage label="All AI spending today" spent={data.dailySpentUsd} limit={data.settings.dailyLimitUsd} />
        <Usage label="All AI spending this month" spent={data.monthlySpentUsd} limit={data.settings.monthlyLimitUsd} />
        <Usage label="Automated spending today" spent={data.automationSpentUsd} limit={data.automationLimitUsd} />
        <Card>
          <CardContent className="space-y-2">
            <p className="text-sm text-muted-foreground">Reserved for active calls</p>
            <p className="text-2xl font-semibold tabular-nums">{usd(data.reservedUsd)}</p>
            <p className="text-xs text-muted-foreground">Released to the actual cost when each call finishes.</p>
          </CardContent>
        </Card>
      </div>

      <form
        className="flex flex-col gap-4 md:gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={saving} className="flex min-w-0 flex-col gap-4 md:gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Overall spending limits</CardTitle>
              <CardDescription>
                Enter amounts in USD. Leave a field empty for no limit, or enter 0 to block paid and free AI calls.
                Before each call, the app reserves its estimated maximum cost and blocks the call if that amount exceeds a limit.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-3">
              <label className="space-y-1 text-sm">
                <span>Daily limit for all AI (USD)</span>
                <Input
                  type="number" min={0} max={1_000_000} step="any" inputMode="decimal" placeholder="No limit"
                  value={draft.daily}
                  onChange={(event) => { const value = event.target.value; change((current) => ({ ...current, daily: value })); }}
                />
              </label>
              <label className="space-y-1 text-sm">
                <span>Monthly limit for all AI (USD)</span>
                <Input
                  type="number" min={0} max={1_000_000} step="any" inputMode="decimal" placeholder="No limit"
                  value={draft.monthly}
                  onChange={(event) => { const value = event.target.value; change((current) => ({ ...current, monthly: value })); }}
                />
              </label>
              <label className="space-y-1 text-sm">
                <span>Daily automation limit (USD)</span>
                <Input
                  type="number" min={0} max={1000} step="any" inputMode="decimal" required
                  value={draft.automation}
                  onChange={(event) => { const value = event.target.value; change((current) => ({ ...current, automation: value })); }}
                />
              </label>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Limits for individual agents</CardTitle>
              <CardDescription>
                Each agent stops making AI calls when it reaches its own limit. Other agents can continue within the overall limits.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-end gap-2 rounded-lg bg-muted/50 p-3">
                <label className="w-full space-y-1 text-sm sm:w-44">
                  <span>Same limit for each agent</span>
                  <Input
                    type="number" min={0} max={1_000_000} step="any" inputMode="decimal" placeholder="USD"
                    value={bulk} onChange={(event) => setBulk(event.target.value)}
                  />
                </label>
                <NativeSelect
                  aria-label="Period for all agents"
                  value={bulkPeriod}
                  onChange={(event) => setBulkPeriod(event.target.value as CostPeriod)}
                >
                  <option value="daily">Daily</option>
                  <option value="monthly">Monthly</option>
                </NativeSelect>
                <Button type="button" variant="outline" disabled={bulk.trim() === ""} onClick={applyToAll}>
                  Apply to every agent
                </Button>
              </div>

              <div className="divide-y">
                <div className="hidden grid-cols-[minmax(0,1.4fr)_1fr_1fr_1.6fr] gap-3 pb-2 text-xs font-medium text-muted-foreground md:grid">
                  <span>Agent</span>
                  <span>Spent today</span>
                  <span>Spent this month</span>
                  <span>Limit (USD)</span>
                </div>
                {data.agents.map((agent) => {
                  const entry = draft.agents[agent.key] ?? { limit: "", period: "daily" as const };
                  const saved = data.settings.agentLimits[agent.key];
                  const used = saved?.period === "monthly" ? agent.monthlySpentUsd : agent.dailySpentUsd;
                  const reached = saved ? used >= saved.limitUsd : false;
                  return (
                    <div key={agent.key} className="grid grid-cols-2 items-center gap-3 py-3 text-sm md:grid-cols-[minmax(0,1.4fr)_1fr_1fr_1.6fr]">
                      <div className="col-span-2 font-medium md:col-span-1">
                        {agent.label}
                        {reached && (
                          <span className="ml-2 rounded-full bg-red-50 px-2 py-0.5 text-xs text-red-700 dark:bg-red-950 dark:text-red-300">
                            Limit reached
                          </span>
                        )}
                      </div>
                      <div className="tabular-nums">
                        <span className="text-xs text-muted-foreground md:hidden">Today: </span>
                        {usd(agent.dailySpentUsd)}
                      </div>
                      <div className="tabular-nums">
                        <span className="text-xs text-muted-foreground md:hidden">This month: </span>
                        {usd(agent.monthlySpentUsd)}
                      </div>
                      <div className="col-span-2 flex gap-2 md:col-span-1">
                        <Input
                          type="number" min={0} max={1_000_000} step="any" inputMode="decimal"
                          aria-label={`${agent.label} limit (USD)`}
                          placeholder="No limit"
                          value={entry.limit}
                          onChange={(event) => changeAgent(agent.key, { limit: event.target.value })}
                        />
                        <NativeSelect
                          aria-label={`${agent.label} limit period`}
                          className="w-28 shrink-0"
                          value={entry.period}
                          onChange={(event) => changeAgent(agent.key, { period: event.target.value as CostPeriod })}
                        >
                          <option value="daily">Daily</option>
                          <option value="monthly">Monthly</option>
                        </NativeSelect>
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Model prices</CardTitle>
              <CardDescription>
                Add the price your provider charges per million tokens. Custom prices apply to future calls.
                For other models, the app uses the provider&apos;s reported charge or its built-in estimate.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <datalist id="cost-model-options">
                {data.models.map((model) => <option key={model.model} value={model.model} />)}
              </datalist>
              {draft.prices.map((price, index) => (
                <div key={price.id} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-[minmax(0,2fr)_1fr_1fr_auto] sm:items-end">
                  <label className="min-w-0 space-y-1 text-sm">
                    <span>Model</span>
                    <Input
                      list="cost-model-options"
                      aria-label={`Model ${index + 1}`}
                      placeholder="Model ID"
                      maxLength={160}
                      value={price.model}
                      onChange={(event) => changePrice(price.id, { model: event.target.value })}
                    />
                  </label>
                  <label className="space-y-1 text-sm">
                    <span>Input price per 1M tokens (USD)</span>
                    <Input
                      type="number" min={0} max={100000} step="any" inputMode="decimal"
                      aria-label={`Model ${index + 1} input price`}
                      value={price.input}
                      onChange={(event) => changePrice(price.id, { input: event.target.value })}
                    />
                  </label>
                  <label className="space-y-1 text-sm">
                    <span>Output price per 1M tokens (USD)</span>
                    <Input
                      type="number" min={0} max={100000} step="any" inputMode="decimal"
                      aria-label={`Model ${index + 1} output price`}
                      value={price.output}
                      onChange={(event) => changePrice(price.id, { output: event.target.value })}
                    />
                  </label>
                  <Button
                    type="button" variant="outline" size="icon"
                    aria-label={`Remove model price ${index + 1}`}
                    onClick={() => change((current) => ({ ...current, prices: current.prices.filter((item) => item.id !== price.id) }))}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  change((current) => ({
                    ...current,
                    prices: [...current.prices, { id: crypto.randomUUID(), model: "", input: "", output: "" }],
                  }))
                }
              >
                <Plus className="size-4" /> Add model price
              </Button>

              {data.models.length > 0 && (
                <details className="pt-2 text-sm">
                  <summary className="cursor-pointer text-muted-foreground">Current prices for known models</summary>
                  <ul className="mt-2 divide-y">
                    {data.models.map((model) => (
                      <li key={model.model} className="flex flex-wrap justify-between gap-2 py-2">
                        <span className="break-all">{model.model}</span>
                        <span className="text-muted-foreground tabular-nums">
                          ${model.inputPerMillion} input · ${model.outputPerMillion} output per 1M tokens
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </CardContent>
          </Card>
        </fieldset>

        <ErrorNote error={error ?? query.error} />
        <SuccessNote message={notice} />
        <div className="flex gap-2 pb-4">
          <Button type="submit" disabled={saving || edits === null}>
            {saving ? "Saving…" : "Save cost limits"}
          </Button>
          {edits !== null && (
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => {
                setEdits(null);
                setError(null);
              }}
            >
              Discard changes
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
