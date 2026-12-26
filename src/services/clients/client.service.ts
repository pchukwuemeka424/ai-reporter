import { z } from "zod";
import { CONTENT_PILLARS } from "@/config/defaults";
import { connectDatabase } from "@/lib/database/connection";
import { UserError } from "@/lib/errors";
import { slugify } from "@/lib/utils";
import { Client } from "@/models/Client";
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
    pillarKeys: z.array(z.string()).max(20),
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
    dailyTopicCount: z.number().int().min(1).max(5),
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
    ...(input.pillarKeys
      ? { pillarKeys: input.pillarKeys.filter((key) => CONTENT_PILLARS.some((pillar) => pillar.key === key)) }
      : {}),
  };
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
  const client = await Client.create({ ...normalise(input), name: input.name, slug: await uniqueSlug(input.name) });
  const { syncClientSchedules } = await import("@/lib/queue/schedules");
  await syncClientSchedules();
  return client.toObject();
}

export async function updateClient(clientId: string, input: ClientInput) {
  await connectDatabase();
  const update = normalise(input);
  const client = await Client.findByIdAndUpdate(clientId, { $set: update }, { returnDocument: "after", runValidators: true });
  if (!client) throw new UserError("Client not found", 404);
  const { syncClientSchedules } = await import("@/lib/queue/schedules");
  await syncClientSchedules();
  return client.toObject();
}
