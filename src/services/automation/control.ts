import { fromZonedTime, formatInTimeZone } from "date-fns-tz";
import { getEnv } from "@/config/env";
import { connectDatabase } from "@/lib/database/connection";
import {
  DEFAULT_SCHEDULES,
  SCHEDULE_KEYS,
  type AutomationSettings,
  type ScheduleKey,
  type ScheduleSetting,
} from "@/lib/automation/config";
import { isAutomatedContext } from "@/lib/live/context";
import { CHEAP_INFERENCE_DEEPSEEK_UNCENSORED } from "@/lib/llm/cheapinference";
import { SystemSettings } from "@/models/SystemSettings";
import { automatedCostSince } from "@/services/costs/budget.service";

export class AutomationInterruptedError extends Error {
  constructor(message = "Automated workflow was interrupted") {
    super(message);
    this.name = "AutomationInterruptedError";
  }
}

export class AutomationBudgetError extends Error {
  constructor(message = "The daily automation spending limit has been reached") {
    super(message);
    this.name = "AutomationBudgetError";
  }
}

export function isControlError(error: unknown): boolean {
  return error instanceof AutomationInterruptedError || error instanceof AutomationBudgetError ||
    (error instanceof Error &&
      (error.name === "AutomationInterruptedError" ||
        error.name === "AutomationBudgetError" ||
        error.name === "CostLimitError"));
}

const state = globalThis as typeof globalThis & { deskWorkerStopping?: boolean };

export function markWorkerStopping(): void {
  state.deskWorkerStopping = true;
}

export function isWorkerStopping(): boolean {
  return Boolean(state.deskWorkerStopping);
}

export async function getAutomationSettings(): Promise<AutomationSettings> {
  await connectDatabase();
  const doc = await SystemSettings.findOne({ key: "default" }).select("automation timezone").lean();
  const saved = (doc?.automation ?? {}) as Partial<AutomationSettings>;
  const env = getEnv();
  const schedules = {} as Record<ScheduleKey, ScheduleSetting>;
  for (const key of SCHEDULE_KEYS) {
    schedules[key] = { ...DEFAULT_SCHEDULES[key], ...(saved.schedules?.[key] ?? {}) };
  }
  const full = await SystemSettings.findOne({ key: "default" }).select("encryptedSecrets.cheapinferenceApiKey").lean();
  const cheap =
    env.DEFAULT_LLM_PROVIDER === "cheapinference" ||
    Boolean(env.CHEAPINFERENCE_API_KEY || full?.encryptedSecrets?.cheapinferenceApiKey);
  return {
    enabled: saved.enabled ?? true,
    timezone: saved.timezone || env.APP_TIMEZONE || "Europe/London",
    schedules,
    newsletterProvider: saved.newsletterProvider ?? (cheap ? "cheapinference" : env.DEFAULT_LLM_PROVIDER),
    newsletterModel:
      saved.newsletterModel ||
      (cheap
        ? env.DEFAULT_LLM_PROVIDER === "cheapinference"
          ? env.DEFAULT_MODEL || CHEAP_INFERENCE_DEEPSEEK_UNCENSORED
          : CHEAP_INFERENCE_DEEPSEEK_UNCENSORED
        : ""),
    telegramRecipient: saved.telegramRecipient ?? "",
    dailyBudgetUsd: saved.dailyBudgetUsd ?? 5,
    activatedAt: saved.activatedAt,
  };
}

export async function saveAutomationSettings(patch: Partial<AutomationSettings>): Promise<AutomationSettings> {
  await connectDatabase();
  const update: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (key === "schedules") {
      for (const [schedule, setting] of Object.entries(value as Record<string, ScheduleSetting>)) {
        update[`automation.schedules.${schedule}`] = setting;
      }
    } else {
      update[`automation.${key}`] = value;
    }
  }
  if (Object.keys(update).length) {
    await SystemSettings.updateOne({ key: "default" }, { $set: update }, { upsert: true });
  }
  return getAutomationSettings();
}

export async function isAutomationEnabled(): Promise<boolean> {
  await connectDatabase();
  const doc = await SystemSettings.findOne({ key: "default" }).select("automation.enabled").lean();
  return (doc?.automation as Partial<AutomationSettings> | undefined)?.enabled !== false;
}

export function startOfDay(now: Date, timezone: string): Date {
  return fromZonedTime(`${formatInTimeZone(now, timezone, "yyyy-MM-dd")}T00:00:00`, timezone);
}

export async function automationSpendToday(timezone: string): Promise<number> {
  const since = startOfDay(new Date(), timezone);
  return automatedCostSince(since);
}

export async function assertBudget(): Promise<void> {
  if (!isAutomatedContext()) return;
  const settings = await getAutomationSettings();
  const spent = await automationSpendToday(settings.timezone);
  if (spent >= settings.dailyBudgetUsd) {
    throw new AutomationBudgetError(
      `The daily automation spending limit of $${settings.dailyBudgetUsd.toFixed(2)} has been reached`,
    );
  }
}

/** Waits while automation is stopped, keeping the current workflow in memory. */
export async function waitForAutomation(onPause?: () => Promise<void>, onResume?: () => Promise<void>): Promise<void> {
  if (!isAutomatedContext()) return;
  let paused = false;
  while (true) {
    if (isWorkerStopping()) throw new AutomationInterruptedError();
    if (await isAutomationEnabled()) break;
    if (!paused) {
      paused = true;
      await onPause?.();
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  if (paused) await onResume?.();
}

export async function setAutomationEnabled(enabled: boolean, actorType: "user" | "telegram", actorId?: string) {
  const { writeAuditLog } = await import("@/services/audit/audit.service");
  const { recordLiveEvent } = await import("@/lib/live/events");
  const wasEnabled = await isAutomationEnabled();
  if (enabled && !wasEnabled) {
    // Approved posts held while automation was stopped become due again.
    const { Publication } = await import("@/models/Publication");
    await Publication.updateMany(
      { status: "scheduled", scheduledFor: { $lt: new Date() } },
      { $set: { scheduledFor: new Date() } },
    );
  }
  await saveAutomationSettings({ enabled });
  await writeAuditLog({
    actorType,
    actorId,
    action: enabled ? "automation.run" : "automation.stop",
    resourceType: "automation",
  });
  await recordLiveEvent({
    from: "editor",
    to: "scheduler",
    status: enabled ? "completed" : "paused",
    summary: enabled ? "Automation started" : "Automation stopped",
  });
  return { enabled };
}
