import { z } from "zod";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { UserError } from "@/lib/errors";
import { LLM_PROVIDERS } from "@/lib/llm/types";
import { SCHEDULE_KEYS, SCHEDULE_LABELS, cronPattern } from "@/lib/automation/config";
import { nextOccurrence } from "@/lib/automation/time";
import { AutomationDelivery, AutomationJob, Newsletter } from "@/models/Automation";
import { getAuthorizedTelegramUserIds, timezoneSchema } from "@/services/settings/settings.service";
import {
  automationSpendToday,
  getAutomationSettings,
  saveAutomationSettings,
} from "@/services/automation/control";
import { newsletterModelOptions } from "@/services/automation/newsletter.service";
import { runAutomationNow } from "@/services/automation/orchestrator";
import { syncAutomationSchedules } from "@/lib/queue/schedules";
import { writeAuditLog } from "@/services/audit/audit.service";
import { readWorkerHeartbeat } from "@/lib/queue/heartbeat";

export async function GET(request: Request) {
  return withClient(
    request,
    async (client) => {
      const clientId = String(client._id);
      const settings = await getAutomationSettings();
      const [jobs, deliveries, newsletters, recipients, spent, worker] = await Promise.all([
        AutomationJob.find({ $or: [{ clientId }, { kind: "research" }] }).sort({ createdAt: -1 }).limit(100).lean(),
        AutomationDelivery.find({ clientId }).sort({ createdAt: -1 }).limit(40).lean(),
        Newsletter.find({ clientId }).sort({ createdAt: -1 }).limit(14).lean(),
        getAuthorizedTelegramUserIds(),
        automationSpendToday(settings.timezone),
        readWorkerHeartbeat().catch(() => null),
      ]);
      const schedules = SCHEDULE_KEYS.map((key) => {
        const setting = settings.schedules[key];
        const last = jobs.find((job) => job.kind === key);
        return {
          key,
          label: SCHEDULE_LABELS[key],
          enabled: setting.enabled,
          time: setting.time,
          cron: cronPattern(key, setting.time),
          nextRun: settings.enabled && setting.enabled
            ? nextOccurrence(key, setting.time, settings.timezone)?.toISOString() ?? null
            : null,
          last: last
            ? {
                id: String(last._id),
                status: last.status,
                result: last.result ?? null,
                error: last.error ?? null,
                at: last.completedAt ?? last.startedAt ?? last.createdAt,
              }
            : null,
        };
      });
      return jsonOk({
        settings,
        schedules,
        recipients,
        spent,
        workerOnline: Boolean(worker),
        deliveries: deliveries.map((item) => ({
          id: String(item._id),
          kind: item.kind,
          title: item.title,
          recipient: item.recipient,
          status: item.status,
          attempts: item.attempts,
          error: item.error ?? null,
          at: item.sentAt ?? item.updatedAt,
        })),
        newsletters: newsletters.map((item) => ({
          id: String(item._id),
          title: item.title,
          date: item.date,
          stories: item.stories,
          model: item.model,
          costUsd: item.costUsd,
          sentAt: item.sentAt ?? null,
        })),
      });
    },
    { limit: 120 },
  );
}

const patchSchema = z
  .object({
    timezone: timezoneSchema,
    schedules: z.partialRecord(
      z.enum(SCHEDULE_KEYS),
      z.object({
        enabled: z.boolean(),
        time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a valid time"),
      }).strict(),
    ),
    newsletterProvider: z.enum(LLM_PROVIDERS),
    newsletterModel: z.string().trim().min(1).max(160),
    telegramRecipient: z.string().trim().max(32),
    dailyBudgetUsd: z.number().min(0).max(1000),
  })
  .partial()
  .strict();

export async function PATCH(request: Request) {
  return withClient(
    request,
    async () => {
      const patch = patchSchema.parse(await request.json());
      const current = await getAutomationSettings();

      if (patch.telegramRecipient) {
        const authorized = await getAuthorizedTelegramUserIds();
        if (!authorized.includes(patch.telegramRecipient)) {
          throw new UserError("Choose an authorized Telegram recipient");
        }
      }

      let newsletterProvider = patch.newsletterProvider ?? current.newsletterProvider;
      let newsletterModel = patch.newsletterModel;
      if (patch.newsletterProvider !== undefined || patch.newsletterModel !== undefined) {
        const options = await newsletterModelOptions(newsletterProvider);
        if (!newsletterModel && newsletterProvider === current.newsletterProvider) {
          newsletterModel = current.newsletterModel;
        }
        if (!newsletterModel) newsletterModel = options[0]?.id;
        if (!newsletterModel || !options.some((option) => option.id === newsletterModel)) {
          throw new UserError("Choose an available low-cost model for the newsletter");
        }
      } else {
        newsletterProvider = current.newsletterProvider;
      }

      const now = new Date().toISOString();
      const schedules = patch.schedules
        ? Object.fromEntries(
            Object.entries(patch.schedules).flatMap(([key, value]) => {
              if (!value) return [];
              const previous = current.schedules[key as (typeof SCHEDULE_KEYS)[number]];
              const changed =
                previous.time !== value.time ||
                previous.enabled !== value.enabled ||
                (patch.timezone !== undefined && patch.timezone !== current.timezone);
              return [[key, { ...value, ...(changed ? { since: now } : previous.since ? { since: previous.since } : {}) }]];
            }),
          )
        : undefined;

      const updatedSchedules =
        patch.timezone && patch.timezone !== current.timezone
          ? Object.fromEntries(
              SCHEDULE_KEYS.map((key) => [
                key,
                { ...(schedules?.[key] ?? current.schedules[key]), since: now },
              ]),
            )
          : schedules;

      const saved = await saveAutomationSettings({
        timezone: patch.timezone,
        schedules: updatedSchedules as Record<(typeof SCHEDULE_KEYS)[number], import("@/lib/automation/config").ScheduleSetting> | undefined,
        ...(newsletterModel ? { newsletterProvider, newsletterModel } : {}),
        telegramRecipient: patch.telegramRecipient,
        dailyBudgetUsd: patch.dailyBudgetUsd,
      });
      const [hour, minute] = saved.schedules.generatePosts.time.split(":").map(Number);
      const { Client } = await import("@/models/Client");
      await Client.updateMany(
        {},
        { $set: { generationHour: hour, generationMinute: minute, timezone: saved.timezone } },
      );
      await syncAutomationSchedules();
      await writeAuditLog({
        actorType: "user",
        action: "automation.update",
        resourceType: "automation",
        details: { fields: Object.keys(patch) },
      });
      return jsonOk(saved);
    },
    { mutate: true },
  );
}

export async function POST(request: Request) {
  return withClient(
    request,
    async (client) => {
      const { kind } = z.object({ kind: z.enum(SCHEDULE_KEYS) }).strict().parse(await request.json());
      return jsonOk(await runAutomationNow(kind, String(client._id)), 202);
    },
    { mutate: true, limit: 20 },
  );
}
