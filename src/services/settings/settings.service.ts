import { z } from "zod";
import { CONTENT_PILLARS, DEFAULT_ROLE_MODELS, RESEARCH_SOURCES, RETIRED_SOURCE_KEYS } from "@/config/defaults";
import { getEnv } from "@/config/env";
import { connectDatabase } from "@/lib/database/connection";
import { decryptSecret, encryptSecret, maskSecret } from "@/lib/security/encryption";
import { ContentPillar } from "@/models/ContentPillar";
import { ResearchSourceRegistry } from "@/models/ResearchSourceRegistry";
import { SystemSettings } from "@/models/SystemSettings";
import type { LlmRole } from "@/types";

export async function ensureDefaults(): Promise<void> {
  await connectDatabase();
  const env = getEnv();

  const existing = await SystemSettings.findOne({ key: "default" });
  if (!existing) {
    await SystemSettings.create({
      key: "default",
      timezone: env.APP_TIMEZONE,
      dailyHour: env.DAILY_CRON_HOUR,
      dailyMinute: env.DAILY_CRON_MINUTE,
      dailyTopicCount: env.DAILY_TOPIC_COUNT,
      topicRepeatDays: env.TOPIC_REPEAT_DAYS,
      qualityMinimumScore: env.QUALITY_MINIMUM_SCORE,
      maxRevisionAttempts: env.MAX_REVISION_ATTEMPTS,
      llm: {
        defaultProvider: env.DEFAULT_LLM_PROVIDER,
        researchModel: env.DEFAULT_MODEL,
        analysisModel: env.DEFAULT_MODEL,
        writingModel: env.DEFAULT_MODEL,
        factCheckingModel: env.DEFAULT_MODEL,
        editorialModel: env.DEFAULT_MODEL,
        fallbackModel: env.FALLBACK_MODEL,
        embeddingModel: env.EMBEDDING_MODEL,
      },
      telegramAuthorizedUserIds: env.telegramAuthorizedUserIds,
      researchSources: RESEARCH_SOURCES.map((source) => ({ ...source })),
    });
  }

  for (const pillar of CONTENT_PILLARS) {
    await ContentPillar.updateOne(
      { key: pillar.key },
      {
        $setOnInsert: {
          key: pillar.key,
          name: pillar.name,
          description: pillar.description,
          topics: [...pillar.topics],
          enabled: true,
        },
      },
      { upsert: true },
    );
  }

  // Addresses follow the code so a corrected feed reaches existing installs. On/off stays the user's choice.
  for (const source of RESEARCH_SOURCES) {
    const { enabled, ...details } = source;
    await ResearchSourceRegistry.updateOne(
      { key: source.key },
      { $set: details, $setOnInsert: { enabled } },
      { upsert: true },
    );
  }
  await ResearchSourceRegistry.updateMany(
    { key: { $in: RETIRED_SOURCE_KEYS } },
    { $set: { enabled: false, lastError: "This feed was retired by its publisher" } },
  );
}

export async function getSettings() {
  await connectDatabase();
  let settings = await SystemSettings.findOne({ key: "default" }).lean();
  if (!settings) {
    await ensureDefaults();
    settings = await SystemSettings.findOne({ key: "default" }).lean();
  }
  if (!settings) {
    throw new Error("System settings are not initialised");
  }
  return settings;
}

export async function getPublicSettings() {
  const settings = await getSettings();
  const env = getEnv();
  return {
    ...settings,
    encryptedSecrets: undefined,
    credentials: {
      openrouterConfigured: Boolean(env.OPENROUTER_API_KEY || settings.encryptedSecrets?.openrouterApiKey),
      openaiConfigured: Boolean(env.OPENAI_API_KEY || settings.encryptedSecrets?.openaiApiKey),
      anthropicConfigured: Boolean(env.ANTHROPIC_API_KEY || settings.encryptedSecrets?.anthropicApiKey),
      telegramConfigured: Boolean(env.TELEGRAM_BOT_TOKEN || settings.encryptedSecrets?.telegramBotToken),
      openrouterMasked: maskSecret(env.OPENROUTER_API_KEY),
    },
  };
}

const model = z.string().trim().max(120);
const secret = z.string().trim().max(500);

function isTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const timezoneSchema = z.string().trim().refine(isTimezone, "Unknown timezone");

export const settingsPatchSchema = z
  .object({
    timezone: timezoneSchema,
    dailyTopicCount: z.number().int().min(1).max(5),
    topicRepeatDays: z.number().int().min(1).max(365),
    qualityMinimumScore: z.number().min(0).max(100),
    maxRevisionAttempts: z.number().int().min(1).max(6),
    llm: z
      .object({
        defaultProvider: z.enum(["openrouter", "openai", "anthropic", "ollama"]),
        researchModel: model,
        analysisModel: model,
        writingModel: model,
        factCheckingModel: model,
        editorialModel: model,
        fallbackModel: model,
      })
      .partial()
      .strict(),
    secrets: z
      .object({
        openrouterApiKey: secret,
        openaiApiKey: secret,
        anthropicApiKey: secret,
        telegramBotToken: secret,
      })
      .partial()
      .strict(),
  })
  .partial()
  .strict();

export type SettingsPatch = z.infer<typeof settingsPatchSchema>;

/**
 * Updates only the fields that were sent. Nested groups are written one field at
 * a time, and a blank model or key means "leave it as it is".
 */
export async function updateSettings(patch: SettingsPatch) {
  await ensureDefaults();
  const { llm = {}, secrets = {}, ...rest } = patch;
  const update: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rest)) {
    if (value !== undefined) update[key] = value;
  }
  for (const [key, value] of Object.entries(llm)) {
    if (value) update[`llm.${key}`] = value;
  }
  for (const [key, value] of Object.entries(secrets)) {
    if (value) update[`encryptedSecrets.${key}`] = encryptSecret(value);
  }
  if (Object.keys(update).length > 0) {
    await SystemSettings.updateOne({ key: "default" }, { $set: update }, { runValidators: true });
  }
  return getPublicSettings();
}

export async function resolveProviderSecret(
  provider: "openrouter" | "openai" | "anthropic" | "telegram",
): Promise<string | undefined> {
  const env = getEnv();
  const settings = await getSettings();
  const encrypted = settings.encryptedSecrets ?? {};

  const fromEnv = {
    openrouter: env.OPENROUTER_API_KEY,
    openai: env.OPENAI_API_KEY,
    anthropic: env.ANTHROPIC_API_KEY,
    telegram: env.TELEGRAM_BOT_TOKEN,
  }[provider];

  if (fromEnv) return fromEnv;

  const encryptedValue = {
    openrouter: encrypted.openrouterApiKey,
    openai: encrypted.openaiApiKey,
    anthropic: encrypted.anthropicApiKey,
    telegram: encrypted.telegramBotToken,
  }[provider];

  return encryptedValue ? decryptSecret(encryptedValue) : undefined;
}

export async function getModelForRole(role: LlmRole): Promise<string> {
  const settings = await getSettings();
  const env = getEnv();
  const map: Record<LlmRole, string | undefined> = {
    research: settings.llm?.researchModel ?? undefined,
    analysis: settings.llm?.analysisModel ?? undefined,
    writing: settings.llm?.writingModel ?? undefined,
    factChecking: settings.llm?.factCheckingModel ?? undefined,
    editorial: settings.llm?.editorialModel ?? undefined,
  };
  return map[role] || env.DEFAULT_MODEL || DEFAULT_ROLE_MODELS[role];
}
