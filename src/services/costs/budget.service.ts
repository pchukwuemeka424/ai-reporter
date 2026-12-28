import { AsyncLocalStorage } from "node:async_hooks";
import mongoose from "mongoose";
import { fromZonedTime, formatInTimeZone } from "date-fns-tz";
import { getEnv } from "@/config/env";
import { connectDatabase } from "@/lib/database/connection";
import { isAutomatedContext } from "@/lib/live/context";
import { COST_AGENTS, defaultCostSettings, type CostOverview, type CostSettings } from "@/lib/llm/budget-config";
import { CostLimitError, CostTrackingError, ProviderCallError } from "@/lib/llm/budget-error";
import { calculateCallCost, getModelRate } from "@/lib/llm/cost";
import type { LlmCompletionRequest, LlmCompletionResult, EmbeddingResult } from "@/lib/llm/types";
import { logger } from "@/lib/logging/logger";
import { AgentRun } from "@/models/AgentRun";
import { CostControl, LlmUsage } from "@/models/CostControl";
import { SystemSettings } from "@/models/SystemSettings";
import type { TokenUsage } from "@/types";

interface CostContext {
  agentName: string;
  executionId: string;
  totalCostUsd: number;
  calls: number;
}

const g = globalThis as typeof globalThis & { deskCostStorage?: AsyncLocalStorage<CostContext> };
const costStorage = (g.deskCostStorage ??= new AsyncLocalStorage<CostContext>());

export function createCostContext(agentName: string, executionId: string): CostContext {
  return { agentName, executionId, totalCostUsd: 0, calls: 0 };
}

export function withCostContext<T>(context: CostContext, fn: () => Promise<T>): Promise<T> {
  return costStorage.run(context, fn);
}

export function contextCost(context: CostContext): number {
  return Math.round(context.totalCostUsd * 1_000_000) / 1_000_000;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface LockDoc {
  _id: string;
  token: string;
  expiresAt: Date;
}

async function withBudgetLock<T>(fn: () => Promise<T>): Promise<T> {
  await connectDatabase();
  const db = mongoose.connection.db;
  if (!db) throw new CostTrackingError("Cost tracking database is unavailable");
  const locks = db.collection<LockDoc>("cost_locks");
  const token = crypto.randomUUID();
  const deadline = Date.now() + 60_000;

  while (true) {
    try {
      const now = new Date();
      await locks.findOneAndUpdate(
        { _id: "budget", expiresAt: { $lte: now } },
        { $set: { token, expiresAt: new Date(now.getTime() + 30_000) } },
        { upsert: true },
      );
      break;
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      if (Date.now() > deadline) throw new CostTrackingError("Could not check the AI cost limit. Try again.");
      await sleep(20 + Math.random() * 30);
    }
  }

  const renew = setInterval(() => {
    void locks
      .updateOne({ _id: "budget", token }, { $set: { expiresAt: new Date(Date.now() + 30_000) } })
      .catch((error) => logger.error({ err: error }, "Could not renew cost tracking lock"));
  }, 10_000);
  renew.unref?.();

  try {
    return await fn();
  } finally {
    clearInterval(renew);
    await locks.deleteOne({ _id: "budget", token });
  }
}

async function readSettings(): Promise<CostSettings> {
  const doc = await CostControl.findOne({ key: "default" }).lean();
  return { ...defaultCostSettings(), ...((doc?.settings ?? {}) as Partial<CostSettings>) };
}

export async function getCostSettings(): Promise<CostSettings> {
  await connectDatabase();
  return readSettings();
}

export async function saveCostSettings(settings: CostSettings): Promise<CostSettings> {
  return withBudgetLock(async () => {
    await CostControl.updateOne({ key: "default" }, { $set: { settings } }, { upsert: true });
    return settings;
  });
}

async function readAutomationBudget() {
  const doc = await SystemSettings.findOne({ key: "default" }).select("automation timezone").lean();
  const automation = (doc?.automation ?? {}) as { timezone?: string; dailyBudgetUsd?: number };
  return {
    timezone: automation.timezone || getEnv().APP_TIMEZONE || "Europe/London",
    dailyBudgetUsd: automation.dailyBudgetUsd ?? 5,
  };
}

function periods(timezone: string) {
  const now = new Date();
  return {
    daily: fromZonedTime(`${formatInTimeZone(now, timezone, "yyyy-MM-dd")}T00:00:00`, timezone),
    monthly: fromZonedTime(`${formatInTimeZone(now, timezone, "yyyy-MM")}-01T00:00:00`, timezone),
  };
}

interface UsageRow {
  agentName: string;
  automated: boolean;
  total: number;
  reserved: number;
}

async function usageSince(since: Date): Promise<UsageRow[]> {
  const now = new Date();
  const active = {
    $and: [{ $eq: ["$status", "reserved"] }, { $gt: ["$leaseUntil", now] }],
  };
  const [ledger, legacy] = await Promise.all([
    LlmUsage.aggregate<UsageRow>([
      {
        $match: {
          $or: [
            { createdAt: { $gte: since } },
            { status: "reserved", leaseUntil: { $gt: now } },
          ],
        },
      },
      {
        $group: {
          _id: { agentName: "$agentName", automated: "$automated" },
          total: { $sum: "$costUsd" },
          reserved: { $sum: { $cond: [active, "$costUsd", 0] } },
        },
      },
      { $project: { _id: 0, agentName: "$_id.agentName", automated: "$_id.automated", total: 1, reserved: 1 } },
    ]),
    AgentRun.aggregate<UsageRow>([
      { $match: { createdAt: { $gte: since }, costTracked: { $ne: true }, estimatedCostUsd: { $gt: 0 } } },
      {
        $group: {
          _id: { agentName: "$agentName", automated: "$automated" },
          total: { $sum: "$estimatedCostUsd" },
        },
      },
      {
        $project: {
          _id: 0,
          agentName: "$_id.agentName",
          automated: "$_id.automated",
          total: 1,
          reserved: { $literal: 0 },
        },
      },
    ]),
  ]);
  return [...ledger, ...legacy];
}

function sum(rows: UsageRow[], field: "total" | "reserved" = "total"): number {
  return rows.reduce((total, row) => total + (row[field] ?? 0), 0);
}

export async function automatedCostSince(since: Date): Promise<number> {
  const rows = await usageSince(since);
  // Display settled spending; active reservations are included when enforcing limits.
  return rows.filter((row) => row.automated).reduce((total, row) => total + row.total - row.reserved, 0);
}

function money(value: number): string {
  if (value === 0) return "$0.00";
  if (Math.abs(value) < 0.01) return `$${value.toFixed(6)}`;
  return `$${value.toFixed(4).replace(/0{1,2}$/, "")}`;
}

interface CallInfo {
  agentName: string;
  model: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  embedding?: boolean;
}

function tokenEstimate(text: string): number {
  return Math.ceil(Buffer.byteLength(text, "utf8") / 3);
}

async function reserve(call: CallInfo) {
  const context = costStorage.getStore();
  const automated = isAutomatedContext();
  const waitUntil = Date.now() + Math.max(60_000, getEnv().LLM_TIMEOUT_MS + 10_000);

  while (true) {
    const outcome = await withBudgetLock(async () => {
      const settings = await readSettings();
      const automation = await readAutomationBudget();
      const range = periods(automation.timezone);
      const rate = getModelRate(call.model, call.provider, settings.modelPrices);
      const estimate = Math.ceil(call.inputTokens * rate.input + call.outputTokens * rate.output) / 1_000_000;
      const agentLimit = settings.agentLimits[call.agentName];
      const hasLimits =
        settings.dailyLimitUsd !== null || settings.monthlyLimitUsd !== null || Boolean(agentLimit) || automated;

      if (hasLimits) {
        const needsMonthly = settings.monthlyLimitUsd !== null || agentLimit?.period === "monthly";
        const daily = await usageSince(range.daily);
        const monthly = needsMonthly ? await usageSince(range.monthly) : [];
        const checks: Array<{ label: string; limit: number; rows: UsageRow[]; thresholdOnly?: boolean }> = [];

        if (settings.dailyLimitUsd !== null) {
          checks.push({ label: "daily AI cost limit", limit: settings.dailyLimitUsd, rows: daily });
        }
        if (settings.monthlyLimitUsd !== null) {
          checks.push({ label: "monthly AI cost limit", limit: settings.monthlyLimitUsd, rows: monthly });
        }
        if (agentLimit) {
          const rows = (agentLimit.period === "monthly" ? monthly : daily).filter(
            (row) => row.agentName === call.agentName,
          );
          const label = COST_AGENTS.find((agent) => agent.key === call.agentName)?.label ?? call.agentName;
          checks.push({ label: `${agentLimit.period} cost limit for ${label}`, limit: agentLimit.limitUsd, rows });
        }
        if (automated) {
          checks.push({
            label: "daily automation spending limit",
            limit: automation.dailyBudgetUsd,
            rows: daily.filter((row) => row.automated),
            thresholdOnly: true,
          });
        }

        let blocked: Error | null = null;
        let canWait = true;
        for (const check of checks) {
          const used = sum(check.rows);
          const reserved = sum(check.rows, "reserved");
          const exceeds = (amount: number) =>
            check.limit === 0 ||
            amount >= check.limit ||
            (!check.thresholdOnly && amount + estimate > check.limit + 1e-12);
          if (!exceeds(used)) continue;

          const error = new CostLimitError(
            `The ${check.label} of ${money(check.limit)} has been reached or does not have enough remaining budget. ` +
              `Used or reserved: ${money(used)}. Next call: up to ${money(estimate)}. ` +
              "Increase the limit on the Cost Limits page or wait for the period to reset.",
          );
          blocked ??= error;
          if (reserved <= 0 || exceeds(used - reserved)) {
            blocked = error;
            canWait = false;
            break;
          }
        }
        if (blocked) return { blocked, canWait };
      }

      const entry = await LlmUsage.create({
        agentName: call.agentName,
        executionId: call.embedding ? undefined : context?.executionId,
        model: call.model,
        provider: call.provider,
        automated,
        costUsd: estimate,
        status: "reserved",
        leaseUntil: new Date(Date.now() + 120_000),
      });
      return { entry, settings, estimate };
    });

    if ("entry" in outcome && outcome.entry && outcome.settings) {
      return { id: outcome.entry._id, settings: outcome.settings, estimate: outcome.estimate ?? 0 };
    }
    if ("blocked" in outcome && outcome.blocked) {
      if (outcome.canWait && Date.now() < waitUntil) {
        await sleep(300);
        continue;
      }
      throw outcome.blocked;
    }
  }
}

function classifyFailure(error: unknown, call: CallInfo, settings: CostSettings, reserved: number): number {
  if (error instanceof ProviderCallError) {
    if (error.details.usage) {
      return calculateCallCost(call.model, call.provider, error.details.usage, settings.modelPrices);
    }
    if (error.details.billed) {
      return Math.min(
        reserved,
        calculateCallCost(
          call.model,
          call.provider,
          { promptTokens: call.inputTokens, completionTokens: 0, totalTokens: call.inputTokens },
          settings.modelPrices,
        ),
      );
    }
    if (error.details.status !== undefined) return 0;
  }

  const message = error instanceof Error ? error.message : String(error);
  if (/not configured|Custom provider base URL is not allowed/i.test(message)) return 0;
  const cause = error instanceof Error ? (error.cause as { code?: string } | undefined) : undefined;
  if (cause?.code && ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"].includes(cause.code)) {
    return 0;
  }

  // The provider may have processed a request that timed out or lost its connection.
  // Count the input tokens as an estimate so repeated failures still consume budget.
  return Math.min(
    reserved,
    calculateCallCost(
      call.model,
      call.provider,
      { promptTokens: call.inputTokens, completionTokens: 0, totalTokens: call.inputTokens },
      settings.modelPrices,
    ),
  );
}

async function settle(id: mongoose.Types.ObjectId | unknown, costUsd: number, usage?: TokenUsage): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await LlmUsage.updateOne(
        { _id: id },
        {
          $set: {
            costUsd,
            status: "settled",
            promptTokens: usage?.promptTokens ?? 0,
            completionTokens: usage?.completionTokens ?? 0,
          },
          $unset: { leaseUntil: "" },
        },
      );
      return;
    } catch (error) {
      lastError = error;
      await sleep(100 * (attempt + 1));
    }
  }
  throw new CostTrackingError("Could not record the cost of an AI call", { cause: lastError });
}

async function metered<T extends LlmCompletionResult | EmbeddingResult>(
  call: CallInfo,
  operation: () => Promise<T>,
): Promise<T> {
  const reservation = await reserve(call);
  const renew = setInterval(() => {
    void LlmUsage.updateOne(
      { _id: reservation.id, status: "reserved" },
      { $set: { leaseUntil: new Date(Date.now() + 120_000) } },
    ).catch((error) => logger.error({ err: error }, "Could not renew AI cost reservation"));
  }, 30_000);
  renew.unref?.();

  const context = costStorage.getStore();
  const addToContext = (cost: number) => {
    if (context && !call.embedding) {
      context.totalCostUsd += cost;
      context.calls += 1;
    }
  };

  try {
    let result: T;
    try {
      result = await operation();
    } catch (error) {
      const cost = classifyFailure(error, call, reservation.settings, reservation.estimate);
      addToContext(cost);
      await settle(reservation.id, cost);
      throw error;
    }

    let usage = result.usage;
    const missingUsage =
      !usage ||
      ((usage.promptTokens ?? 0) === 0 &&
        (usage.completionTokens ?? 0) === 0 &&
        typeof usage.costUsd !== "number");
    if (missingUsage && call.provider !== "ollama") {
      const outputTokens = "text" in result ? tokenEstimate(result.text) : 0;
      usage = {
        promptTokens: call.inputTokens,
        completionTokens: outputTokens,
        totalTokens: call.inputTokens + outputTokens,
      };
    }

    const prices = reservation.settings.modelPrices;
    const requestedCustom = prices.some((price) => price.model.toLowerCase() === call.model.toLowerCase());
    const returnedCustom = prices.some((price) => price.model.toLowerCase() === result.model.toLowerCase());
    const pricingModel = requestedCustom
      ? call.model
      : returnedCustom
        ? result.model
        : call.embedding
          ? call.model
          : result.model || call.model;
    const cost = calculateCallCost(pricingModel, result.provider || call.provider, usage, prices);
    addToContext(cost);

    try {
      await settle(reservation.id, cost, usage);
    } catch (error) {
      // Keep the reservation counted and return the paid result to the caller.
      logger.error({ err: error }, "Could not settle AI cost; reservation remains recorded");
    }
    return { ...result, usage: { ...usage, costUsd: cost } };
  } finally {
    clearInterval(renew);
  }
}

export function defaultMaxTokens(provider: string, model: string): number {
  if (provider === "openrouter") return 4096;
  if (provider === "cheapinference" && !/(^|\/)claude/i.test(model)) return 4096;
  return 1800;
}

export async function meteredCompletion(
  provider: LlmCompletionResult["provider"],
  model: string,
  request: LlmCompletionRequest,
  operation: () => Promise<LlmCompletionResult>,
): Promise<LlmCompletionResult> {
  const agentName = costStorage.getStore()?.agentName ?? request.agentName ?? "other";
  return metered(
    {
      agentName,
      model,
      provider,
      inputTokens: request.messages.reduce((total, message) => total + tokenEstimate(message.content) + 8, 0),
      outputTokens: request.maxTokens ?? defaultMaxTokens(provider, model),
    },
    operation,
  );
}

export async function meteredEmbedding(
  provider: string,
  texts: string[],
  operation: () => Promise<EmbeddingResult>,
): Promise<EmbeddingResult> {
  return metered(
    {
      agentName: "embeddings",
      model: getEnv().EMBEDDING_MODEL,
      provider,
      inputTokens: texts.reduce((total, text) => total + tokenEstimate(text), 0),
      outputTokens: 0,
      embedding: true,
    },
    operation,
  );
}

export async function getCostOverview(): Promise<CostOverview> {
  await connectDatabase();
  const [settings, automation] = await Promise.all([readSettings(), readAutomationBudget()]);
  const range = periods(automation.timezone);
  const [daily, monthly, recentModels, system] = await Promise.all([
    usageSince(range.daily),
    usageSince(range.monthly),
    LlmUsage.distinct("model"),
    SystemSettings.findOne({ key: "default" }).select("llm").lean(),
  ]);
  const settled = (rows: UsageRow[]) => rows.reduce((total, row) => total + row.total - row.reserved, 0);

  const llm = (system?.llm ?? {}) as Record<string, unknown>;
  const modelNames = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === "string" && value.trim()) modelNames.add(value.trim());
  };
  add(getEnv().DEFAULT_MODEL);
  for (const key of ["researchModel", "analysisModel", "writingModel", "factCheckingModel", "editorialModel", "fallbackModel"]) {
    add(llm[key]);
  }
  if (llm.agentModels && typeof llm.agentModels === "object") {
    Object.values(llm.agentModels as Record<string, unknown>).forEach(add);
  }
  add(getEnv().EMBEDDING_MODEL);
  recentModels.slice(-50).forEach(add);
  settings.modelPrices.forEach((price) => add(price.model));

  const known = new Set(COST_AGENTS.map((agent) => agent.key));
  const extra = [...new Set(monthly.map((row) => row.agentName))]
    .filter((key) => !known.has(key))
    .map((key) => ({ key, label: key }));

  return {
    settings,
    timezone: automation.timezone,
    dailySpentUsd: settled(daily),
    monthlySpentUsd: settled(monthly),
    reservedUsd: sum(monthly, "reserved"),
    automationLimitUsd: automation.dailyBudgetUsd,
    automationSpentUsd: settled(daily.filter((row) => row.automated)),
    agents: [...COST_AGENTS, ...extra].map((agent) => ({
      ...agent,
      dailySpentUsd: settled(daily.filter((row) => row.agentName === agent.key)),
      monthlySpentUsd: settled(monthly.filter((row) => row.agentName === agent.key)),
      reservedUsd: sum(monthly.filter((row) => row.agentName === agent.key), "reserved"),
    })),
    models: [...modelNames].map((model) => {
      const rate = getModelRate(model, undefined, settings.modelPrices);
      return { model, inputPerMillion: rate.input, outputPerMillion: rate.output };
    }),
  };
}
