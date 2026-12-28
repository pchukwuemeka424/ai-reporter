import { connectDatabase } from "@/lib/database/connection";
import { logger } from "@/lib/logging/logger";
import { getDailyQueue, getPublishQueue } from "@/lib/queue/queues";
import { Client } from "@/models/Client";

const PREFIX = "client-";

export function scheduleId(clientId: string): string {
  return `${PREFIX}${clientId}`;
}

export function schedulePattern(hour: number, minute: number): string {
  return `${minute} ${hour} * * *`;
}

/**
 * Keeps one repeating job per active client, in that client's timezone.
 * Redis being down must not block saving a client; the worker syncs again on start.
 */
export async function syncClientSchedules(): Promise<void> {
  try {
    await connectDatabase();
    const queue = getDailyQueue();
    const { SystemSettings } = await import("@/models/SystemSettings");
    const settings = await SystemSettings.findOne({ key: "default" }).select("automation.activatedAt").lean();
    if ((settings?.automation as { activatedAt?: string } | undefined)?.activatedAt) {
      // The unified automation schedules replace the former per-client schedules.
      for (const scheduler of await queue.getJobSchedulers()) {
        if (scheduler.key.startsWith(PREFIX)) await queue.removeJobScheduler(scheduler.key);
      }
      await syncAutomationSchedules();
      return;
    }
    const clients = await Client.find().lean();
    const wanted = new Set<string>();
    for (const client of clients) {
      const id = scheduleId(String(client._id));
      if (!client.active) {
        await queue.removeJobScheduler(id);
        continue;
      }
      wanted.add(id);
      await queue.upsertJobScheduler(
        id,
        { pattern: schedulePattern(client.generationHour ?? 6, client.generationMinute ?? 0), tz: client.timezone },
        { name: "daily-content", data: { clientId: String(client._id), scheduled: true } },
      );
    }
    for (const scheduler of await queue.getJobSchedulers()) {
      if (scheduler.key.startsWith(PREFIX) && !wanted.has(scheduler.key)) {
        await queue.removeJobScheduler(scheduler.key);
      }
    }
  } catch (error) {
    logger.error({ err: error }, "Client schedules could not be synced");
  }
}

/** Checks for due publications every 30 seconds. Each publish job runs once. */
export async function syncPublishScheduler(): Promise<void> {
  try {
    await getPublishQueue().upsertJobScheduler(
      "publish-tick",
      { every: 30_000 },
      { name: "publish-tick", data: { tick: true } },
    );
  } catch (error) {
    logger.error({ err: error }, "Publish scheduler could not be synced");
  }
}

/** Registers one BullMQ cron trigger per automation task, plus a reconciliation tick for catch-up. */
export async function syncAutomationSchedules(): Promise<void> {
  try {
    const { getAutomationQueue } = await import("@/lib/queue/queues");
    const { getAutomationSettings } = await import("@/services/automation/control");
    const { SCHEDULE_KEYS, cronPattern } = await import("@/lib/automation/config");
    const queue = getAutomationQueue();
    const settings = await getAutomationSettings();
    for (const key of SCHEDULE_KEYS) {
      const id = `automation-${key}`;
      const schedule = settings.schedules[key];
      if (!schedule.enabled) {
        await queue.removeJobScheduler(id);
        continue;
      }
      await queue.upsertJobScheduler(
        id,
        { pattern: cronPattern(key, schedule.time), tz: settings.timezone },
        { name: "automation-tick", data: { tick: true } },
      );
    }
    await queue.upsertJobScheduler(
      "automation-reconcile",
      { every: 30_000 },
      { name: "automation-tick", data: { tick: true } },
    );
  } catch (error) {
    logger.error({ err: error }, "Automation schedules could not be synced");
  }
}
