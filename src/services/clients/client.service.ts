import { z } from "zod";
import { connectDatabase } from "@/lib/database/connection";
import { UserError } from "@/lib/errors";
import { slugify } from "@/lib/utils";
import { Client } from "@/models/Client";
import { ContentPillar } from "@/models/ContentPillar";
import { timezoneSchema } from "@/services/settings/settings.service";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time such as 09:30");
const phrase = z.string().trim().min(1).max(80);

export const clientInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    timezone: timezoneSchema,
    brandVoice: z.string().trim().max(500),
    audience: z.string().trim().max(500),
    bannedPhrases: z.array(phrase).max(40),
    callToAction: z.string().trim().max(300),
    pillarKeys: z.array(z.string()).max(40),
    platforms: z.array(z.enum(["facebook", "linkedin"])).min(1),
    postingSlots: z
      .array(
        z.object({
          platform: z.enum(["facebook", "linkedin"]).optional(),
          weekday: z.number().int().min(0).max(6),
          time,
        }),
      )
      .max(28),
    approvers: z.array(z.string().trim().regex(/^\d+$/, "Telegram IDs are numbers")).max(20),
    active: z.boolean(),
    generationHour: z.number().int().min(0).max(23),
    generationMinute: z.number().int().min(0).max(59),
    // One post per day. Older clients may still send a higher number.
    dailyTopicCount: z.number().int().min(1).max(5).transform(() => 1),
    topicRepeatDays: z.number().int().min(1).max(365),
    regionalRelevance: z.string().trim().max(200),
    technicalDepth: z.enum(["accessible", "balanced", "technical"]),
    postLength: z.enum(["short", "medium", "long"]),
    hashtags: z.array(z.string().trim().regex(/^#?\w[\w-]*$/, "Hashtags are single words")).max(12),
    qualityMinimumScore: z.number().min(0).max(100),
    publishingPaused: z.boolean(),
    monthlyFee: z.number().min(0).max(1_000_000).nullable(),
  })
  .partial()
  .strict();

export type ClientInput = z.infer<typeof clientInputSchema>;

function normalise(input: ClientInput): ClientInput {
  return {
    ...input,
    ...(input.hashtags ? { hashtags: input.hashtags.map((tag) => (tag.startsWith("#") ? tag : `#${tag}`)) } : {}),
  };
}

async function allowedPillarKeys(keys: string[]) {
  const pillars = await ContentPillar.find({ key: { $in: keys } }).select("key").lean();
  const allowed = new Set(pillars.map((pillar) => pillar.key));
  return keys.filter((key) => allowed.has(key));
}

async function uniqueSlug(name: string): Promise<string> {
  const base = slugify(name) || "client";
  let slug = base;
  for (let n = 2; await Client.exists({ slug }); n += 1) slug = `${base}-${n}`;
  return slug;
}

export async function listClients() {
  await connectDatabase();
  return Client.find().sort({ name: 1 }).lean();
}

export async function getClient(clientId: string) {
  await connectDatabase();
  const client = await Client.findById(clientId).lean();
  if (!client) throw new UserError("Client not found", 404);
  return client;
}

export async function createClient(input: ClientInput) {
  await connectDatabase();
  if (!input.name) throw new UserError("Client name is required");
  const payload = normalise(input);
  if (payload.pillarKeys) payload.pillarKeys = await allowedPillarKeys(payload.pillarKeys);
  const client = await Client.create({ ...payload, name: input.name, slug: await uniqueSlug(input.name) });
  const { syncClientSchedules } = await import("@/lib/queue/schedules");
  await syncClientSchedules();
  return client.toObject();
}

export async function updateClient(clientId: string, input: ClientInput) {
  await connectDatabase();
  const update = normalise(input);
  if (update.pillarKeys) update.pillarKeys = await allowedPillarKeys(update.pillarKeys);
  const previous = await Client.findById(clientId).select("generationHour generationMinute timezone").lean();
  const client = await Client.findByIdAndUpdate(clientId, { $set: update }, { returnDocument: "after", runValidators: true });
  if (!client) throw new UserError("Client not found", 404);
  if (previous) {
    const { getAutomationSettings, saveAutomationSettings } = await import("@/services/automation/control");
    const automation = await getAutomationSettings();
    if (automation.activatedAt) {
      const pad = (value: number) => String(value).padStart(2, "0");
      const before = `${pad(previous.generationHour ?? 6)}:${pad(previous.generationMinute ?? 0)}`;
      const after = `${pad(client.generationHour ?? 6)}:${pad(client.generationMinute ?? 0)}`;
      const now = new Date().toISOString();
      if (before !== after) {
        await saveAutomationSettings({
          schedules: {
            ...automation.schedules,
            generatePosts: { ...automation.schedules.generatePosts, time: after, since: now },
          },
        });
      }
      if (previous.timezone !== client.timezone) {
        await saveAutomationSettings({
          timezone: client.timezone,
          schedules: Object.fromEntries(
            Object.entries((await getAutomationSettings()).schedules).map(([key, value]) => [key, { ...value, since: now }]),
          ) as typeof automation.schedules,
        });
      }
    }
  }
  const { syncClientSchedules } = await import("@/lib/queue/schedules");
  await syncClientSchedules();
  return client.toObject();
}
