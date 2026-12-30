import { z } from "zod";
import {
  CONSULTANT_PILLAR_KEYS,
  CONSULTANT_ROLLOUT,
  CONTENT_PILLARS,
  PRE_CONSULTANT_PILLAR_KEYS,
  RESTORED_SOURCE_KEYS,
  DEFAULT_AGENT_MODELS,
  DEFAULT_ROLE_MODELS,
  LEGACY_PRODUCT_NAMES,
  PRE_VIBE_PILLAR_KEYS,
  RESEARCH_SOURCES,
  RETIRED_PILLAR_KEYS,
  RETIRED_SOURCE_KEYS,
  VIBE_PILLAR_KEY,
  deskPillarKeysForClient,
} from "@/config/defaults";
import { getEnv } from "@/config/env";
import { connectDatabase } from "@/lib/database/connection";
import { decryptSecret, encryptSecret, maskSecret } from "@/lib/security/encryption";
import { ContentPillar } from "@/models/ContentPillar";
import { ResearchSourceRegistry } from "@/models/ResearchSourceRegistry";
import { SystemSettings } from "@/models/SystemSettings";
import { cheapInferenceBaseUrl } from "@/lib/llm/cheapinference";
import { isLlmProviderName, type LlmProviderName } from "@/lib/llm/types";
import type { AgentName, LlmRole } from "@/types";

const DEFAULT_APP_NAME = "AI Risk Desk";

export async function ensureDefaults(): Promise<void> {
  await connectDatabase();
  const env = getEnv();

  const existing = await SystemSettings.findOne({ key: "default" });
  if (!existing) {
    try {
      await SystemSettings.create({
        key: "default",
        timezone: env.APP_TIMEZONE,
        dailyHour: env.DAILY_CRON_HOUR,
        dailyMinute: env.DAILY_CRON_MINUTE,
        dailyTopicCount: env.DAILY_TOPIC_COUNT,
        topicRepeatDays: env.TOPIC_REPEAT_DAYS,
        qualityMinimumScore: env.QUALITY_MINIMUM_SCORE,
        maxRevisionAttempts: env.MAX_REVISION_ATTEMPTS,
        appName: env.APP_NAME || DEFAULT_APP_NAME,
        llm: {
          defaultProvider: env.DEFAULT_LLM_PROVIDER,
          researchModel: env.DEFAULT_MODEL,
          analysisModel: env.DEFAULT_MODEL,
          writingModel: env.DEFAULT_MODEL,
          factCheckingModel: env.DEFAULT_MODEL,
          editorialModel: env.DEFAULT_MODEL,
          fallbackModel: env.FALLBACK_MODEL,
          agentModels: { ...DEFAULT_AGENT_MODELS },
        },
      });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  } else if (LEGACY_PRODUCT_NAMES.includes(existing.appName as (typeof LEGACY_PRODUCT_NAMES)[number])) {
    existing.appName = DEFAULT_APP_NAME;
    await existing.save();
  }

  if (existing) {
    const current = { ...((existing.llm?.agentModels as Record<string, string> | undefined) ?? {}) };
    let changed = false;
    for (const [agent, model] of Object.entries(DEFAULT_AGENT_MODELS)) {
      if (!current[agent]) {
        // The strategist is new. Start it on the model already chosen for the same kind of work.
        current[agent] =
          (agent === "topic-strategist" && current["assignment-editor"]) ||
          (agent === "copy-editor" && (current["professional-desk"] || existing.llm?.writingModel)) ||
          model;
        changed = true;
      }
    }
    if (changed) {
      await SystemSettings.updateOne({ key: "default" }, { $set: { "llm.agentModels": current } });
    }
  }

  for (const pillar of CONTENT_PILLARS) {
    await ContentPillar.updateOne(
      { key: pillar.key },
      {
        $set: {
          name: pillar.name,
          description: pillar.description,
          topics: [...pillar.topics],
        },
        // On/off stays the user's choice after the first install.
        $setOnInsert: { key: pillar.key, enabled: true },
      },
      { upsert: true },
    );
  }
  await ContentPillar.updateMany({ key: { $in: RETIRED_PILLAR_KEYS } }, { $set: { enabled: false } });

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
    { $set: { enabled: false, lastError: "This feed is retired from the AI Risk Desk" } },
  );

  const { migrateToClients } = await import("@/services/clients/migrate");
  await migrateToClients();

  const { Client } = await import("@/models/Client");
  const { Topic } = await import("@/models/Topic");
  if (!(await SystemSettings.exists({ key: "default", appliedRollouts: VIBE_PILLAR_KEY }))) {
    await Client.updateMany({ pillarKeys: { $all: PRE_VIBE_PILLAR_KEYS } }, { $addToSet: { pillarKeys: VIBE_PILLAR_KEY } });
    await SystemSettings.updateOne({ key: "default" }, { $addToSet: { appliedRollouts: VIBE_PILLAR_KEY } });
  }
  if (!(await SystemSettings.exists({ key: "default", appliedRollouts: CONSULTANT_ROLLOUT }))) {
    await Client.updateMany(
      { pillarKeys: { $all: PRE_CONSULTANT_PILLAR_KEYS } },
      { $addToSet: { pillarKeys: { $each: CONSULTANT_PILLAR_KEYS } } },
    );
    await ResearchSourceRegistry.updateMany(
      { key: { $in: RESTORED_SOURCE_KEYS } },
      { $set: { enabled: true }, $unset: { lastError: 1 } },
    );
    await SystemSettings.updateOne({ key: "default" }, { $addToSet: { appliedRollouts: CONSULTANT_ROLLOUT } });
  }
  const clients = await Client.find().select("name pillarKeys").lean();
  for (const client of clients) {
    const update: Record<string, unknown> = {};
    if (LEGACY_PRODUCT_NAMES.includes(client.name as (typeof LEGACY_PRODUCT_NAMES)[number])) {
      update.name = DEFAULT_APP_NAME;
    }
    const nextKeys = deskPillarKeysForClient(client.pillarKeys);
    const currentKeys = client.pillarKeys ?? [];
    if (nextKeys.length !== currentKeys.length || nextKeys.some((key, index) => key !== currentKeys[index])) {
      update.pillarKeys = nextKeys;
    }
    if (Object.keys(update).length) {
      await Client.updateOne({ _id: client._id }, { $set: update });
    }
  }
  await Topic.updateMany(
    { pillarKey: { $in: RETIRED_PILLAR_KEYS }, status: { $nin: ["archived", "published"] } },
    { $set: { status: "archived", skipReason: "Retired CVE or pre-desk pillar" } },
  );

  const { autoMigrateDailyPosts } = await import("@/services/content/daily-migration");
  await autoMigrateDailyPosts();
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

function publicMail(settings: Awaited<ReturnType<typeof getSettings>>) {
  return {
    provider: settings.mail?.provider === "resend" ? "resend" : "smtp",
    fromEmail: settings.mail?.fromEmail ?? "",
    fromName: settings.mail?.fromName ?? "",
    smtpHost: settings.mail?.smtpHost ?? "",
    smtpPort: settings.mail?.smtpPort ?? 587,
    smtpSecure: Boolean(settings.mail?.smtpSecure),
    smtpUsername: settings.mail?.smtpUsername ?? "",
    emailApprovedCopy: Boolean(settings.mail?.emailApprovedCopy),
    approvalCopyEmail: settings.mail?.approvalCopyEmail ?? "",
  };
}

export async function getPublicSettings() {
  const settings = await getSettings();
  const env = getEnv();
  const logoConfigured = Boolean(settings.logo?.data && settings.logo?.mimeType);
  const publicSettings = { ...settings };
  delete publicSettings.encryptedSecrets;
  delete publicSettings.logo;
  const cheapinferenceKey = await resolveProviderSecret("cheapinference");
  return {
    ...publicSettings,
    appName: settings.appName?.trim() || env.APP_NAME || DEFAULT_APP_NAME,
    logoConfigured,
    logoUpdatedAt: logoConfigured ? (settings.logo?.updatedAt ?? null) : null,
    mail: publicMail(settings),
    telegramAuthorizedUserIds: [
      ...new Set([...(settings.telegramAuthorizedUserIds ?? []), ...env.telegramAuthorizedUserIds]),
    ],
    credentials: {
      openrouterConfigured: Boolean(env.OPENROUTER_API_KEY || settings.encryptedSecrets?.openrouterApiKey),
      openaiConfigured: Boolean(env.OPENAI_API_KEY || settings.encryptedSecrets?.openaiApiKey),
      anthropicConfigured: Boolean(env.ANTHROPIC_API_KEY || settings.encryptedSecrets?.anthropicApiKey),
      cheapinferenceConfigured: Boolean(env.CHEAPINFERENCE_API_KEY || settings.encryptedSecrets?.cheapinferenceApiKey),
      customConfigured: Boolean(
        (settings.llm?.customBaseUrl || env.CUSTOM_LLM_BASE_URL) &&
          (env.CUSTOM_LLM_API_KEY || settings.encryptedSecrets?.customApiKey || settings.llm?.customBaseUrl || env.CUSTOM_LLM_BASE_URL),
      ),
      ollamaConfigured: Boolean(env.OLLAMA_BASE_URL),
      telegramConfigured: Boolean(env.TELEGRAM_BOT_TOKEN || settings.encryptedSecrets?.telegramBotToken),
      smtpConfigured: Boolean(settings.mail?.smtpHost && settings.encryptedSecrets?.smtpPassword),
      resendConfigured: Boolean(settings.encryptedSecrets?.resendApiKey),
      openrouterMasked: maskSecret(env.OPENROUTER_API_KEY || decryptOptional(settings.encryptedSecrets?.openrouterApiKey)),
      openaiMasked: maskSecret(env.OPENAI_API_KEY || decryptOptional(settings.encryptedSecrets?.openaiApiKey)),
      anthropicMasked: maskSecret(env.ANTHROPIC_API_KEY || decryptOptional(settings.encryptedSecrets?.anthropicApiKey)),
      cheapinferenceMasked: maskSecret(env.CHEAPINFERENCE_API_KEY || decryptOptional(settings.encryptedSecrets?.cheapinferenceApiKey)),
      cheapinferenceBaseUrl: cheapInferenceBaseUrl(cheapinferenceKey),
      customMasked: maskSecret(env.CUSTOM_LLM_API_KEY || decryptOptional(settings.encryptedSecrets?.customApiKey)),
    },
  };
}

function decryptOptional(value: string | undefined) {
  if (!value) return undefined;
  try {
    return decryptSecret(value);
  } catch {
    return undefined;
  }
}

export async function getAppName(): Promise<string> {
  try {
    await ensureDefaults();
    const settings = await getPublicSettings();
    return settings.appName;
  } catch {
    return getEnv().APP_NAME || DEFAULT_APP_NAME;
  }
}

const model = z.string().trim().max(120);
const secret = z.string().trim().max(500);
const optionalEmail = z
  .string()
  .trim()
  .max(254)
  .refine((value) => value === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), "Enter a valid email");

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
    dailyHour: z.number().int().min(0).max(23),
    dailyMinute: z.number().int().min(0).max(59),
    dailyTopicCount: z.number().int().min(1).max(5).transform(() => 1),
    topicRepeatDays: z.number().int().min(1).max(365),
    qualityMinimumScore: z.number().min(0).max(100),
    maxRevisionAttempts: z.number().int().min(1).max(6),
    publishingPaused: z.boolean(),
    appName: z.string().trim().min(1).max(80),
    telegramAuthorizedUserIds: z.union([
      z.array(z.string().trim().min(1).max(32)).max(50),
      z.string().trim().max(500),
    ]),
    llm: z
      .object({
        defaultProvider: z.enum(["openrouter", "openai", "anthropic", "ollama", "cheapinference", "custom"]),
        researchModel: model,
        analysisModel: model,
        writingModel: model,
        factCheckingModel: model,
        editorialModel: model,
        fallbackModel: model,
        agentModels: z.record(z.string(), model),
        customName: z.string().trim().max(80),
        customBaseUrl: z.union([z.literal(""), z.string().trim().url().max(300)]),
      })
      .partial()
      .strict(),
    mail: z
      .object({
        provider: z.enum(["smtp", "resend"]),
        fromEmail: optionalEmail,
        fromName: z.string().trim().max(120),
        smtpHost: z.string().trim().max(253),
        smtpPort: z.number().int().min(1).max(65535),
        smtpSecure: z.boolean(),
        smtpUsername: z.string().trim().max(254),
        emailApprovedCopy: z.boolean(),
        approvalCopyEmail: optionalEmail,
      })
      .partial()
      .strict(),
    secrets: z
      .object({
        openrouterApiKey: secret,
        openaiApiKey: secret,
        anthropicApiKey: secret,
        cheapinferenceApiKey: secret,
        customApiKey: secret,
        telegramBotToken: secret,
        smtpPassword: secret,
        resendApiKey: secret,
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
  const { llm = {}, secrets = {}, mail = {}, telegramAuthorizedUserIds, ...rest } = patch;
  const update: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rest)) {
    if (value !== undefined) update[key] = value;
  }
  if (telegramAuthorizedUserIds !== undefined) {
    const ids = Array.isArray(telegramAuthorizedUserIds)
      ? telegramAuthorizedUserIds
      : telegramAuthorizedUserIds.split(",").map((item) => item.trim()).filter(Boolean);
    if (ids.length > 0) update.telegramAuthorizedUserIds = [...new Set(ids)];
  }
  const { agentModels, ...roleModels } = llm;
  for (const [key, value] of Object.entries(roleModels)) {
    if (value) update[`llm.${key}`] = value;
  }
  if (agentModels) {
    for (const [agent, value] of Object.entries(agentModels)) {
      if (value) update[`llm.agentModels.${agent}`] = value;
    }
  }
  for (const [key, value] of Object.entries(mail)) {
    if (value !== undefined) update[`mail.${key}`] = value;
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
  provider: "openrouter" | "openai" | "anthropic" | "cheapinference" | "custom" | "telegram",
): Promise<string | undefined> {
  const env = getEnv();
  const settings = await getSettings();
  const encrypted = settings.encryptedSecrets ?? {};

  const fromEnv = {
    openrouter: env.OPENROUTER_API_KEY,
    openai: env.OPENAI_API_KEY,
    anthropic: env.ANTHROPIC_API_KEY,
    cheapinference: env.CHEAPINFERENCE_API_KEY,
    custom: env.CUSTOM_LLM_API_KEY,
    telegram: env.TELEGRAM_BOT_TOKEN,
  }[provider];

  if (fromEnv) return fromEnv;

  const encryptedValue = {
    openrouter: encrypted.openrouterApiKey,
    openai: encrypted.openaiApiKey,
    anthropic: encrypted.anthropicApiKey,
    cheapinference: encrypted.cheapinferenceApiKey,
    custom: encrypted.customApiKey,
    telegram: encrypted.telegramBotToken,
  }[provider];

  return encryptedValue ? decryptSecret(encryptedValue) : undefined;
}

export async function getCustomLlmBaseUrl(): Promise<string | undefined> {
  const settings = await getSettings();
  return settings.llm?.customBaseUrl?.trim() || getEnv().CUSTOM_LLM_BASE_URL;
}

export async function getSavedProvider(): Promise<LlmProviderName> {
  const settings = await getSettings();
  const saved = settings.llm?.defaultProvider;
  if (isLlmProviderName(saved)) return saved;
  return getEnv().DEFAULT_LLM_PROVIDER;
}

export async function getAuthorizedTelegramUserIds(): Promise<string[]> {
  const settings = await getSettings();
  return [...new Set([...(settings.telegramAuthorizedUserIds ?? []), ...getEnv().telegramAuthorizedUserIds])];
}

export async function hasLiveLlmCredentials(): Promise<boolean> {
  const provider = await getSavedProvider();
  if (provider === "ollama") return Boolean(getEnv().OLLAMA_BASE_URL);
  if (provider === "custom") return Boolean(await getCustomLlmBaseUrl());
  return Boolean(await resolveProviderSecret(provider));
}

export async function hasLiveTelegramConfig(): Promise<boolean> {
  const token = await resolveProviderSecret("telegram");
  if (!token) return false;
  const ids = await getAuthorizedTelegramUserIds();
  if (ids.length > 0) return true;
  const { Client } = await import("@/models/Client");
  return Boolean(await Client.exists({ approvers: { $exists: true, $ne: [] }, active: true }));
}

export async function resolveMailSecret(kind: "smtpPassword" | "resendApiKey"): Promise<string | undefined> {
  const settings = await getSettings();
  const encrypted = settings.encryptedSecrets?.[kind];
  return encrypted ? decryptSecret(encrypted) : undefined;
}

export async function saveLogo(buffer: Buffer, mimeType: string) {
  await ensureDefaults();
  await SystemSettings.updateOne(
    { key: "default" },
    { $set: { logo: { data: buffer, mimeType, updatedAt: new Date() } } },
    { runValidators: true },
  );
  return getPublicSettings();
}

export async function getLogo() {
  const settings = await getSettings();
  const data = settings.logo?.data;
  const mimeType = settings.logo?.mimeType;
  if (!data || !mimeType) return null;
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data as unknown as Uint8Array);
  return { buffer, mimeType, updatedAt: settings.logo?.updatedAt ?? null };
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

export async function getModelForAgent(agentName: AgentName, role: LlmRole): Promise<string> {
  const settings = await getSettings();
  const saved = (settings.llm?.agentModels as Record<string, string> | undefined)?.[agentName];
  if (saved) return saved;
  return DEFAULT_AGENT_MODELS[agentName] || (await getModelForRole(role));
}
