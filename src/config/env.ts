import { z } from "zod";
import { APP_DEFAULTS } from "@/config/defaults";

const optionalString = z
  .string()
  .optional()
  .transform((value) => (value && value.trim().length > 0 ? value.trim() : undefined));

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_NAME: z.string().default("AI Risk Desk"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  APP_TIMEZONE: z.string().default(APP_DEFAULTS.timezone),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
  MONGODB_DB: z.string().default("cybershield"),
  ATLAS_VECTOR_INDEX: z.string().default("research_documents_vector"),
  ATLAS_VECTOR_SEARCH_ENABLED: z
    .string()
    .optional()
    .transform((value) => value === "true"),
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),
  AUTH_SECRET: z.string().min(16, "AUTH_SECRET must be at least 16 characters"),
  ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "ENCRYPTION_KEY must be 64 hex characters"),
  TELEGRAM_BOT_TOKEN: optionalString,
  TELEGRAM_AUTHORIZED_USER_IDS: z.string().optional().default(""),
  TELEGRAM_WEBHOOK_SECRET: optionalString,
  TELEGRAM_POLLING: z
    .string()
    .optional()
    .transform((value) => value !== "false"),
  DEFAULT_LLM_PROVIDER: z.enum(["openrouter", "openai", "anthropic", "ollama", "cheapinference", "custom"]).default("openrouter"),
  DEFAULT_MODEL: z.string().default("openai/gpt-4.1-mini"),
  FALLBACK_MODEL: z.string().default("openai/gpt-4o-mini"),
  EMBEDDING_PROVIDER: z.enum(["openrouter", "openai", "ollama", "cheapinference", "custom"]).default("openrouter"),
  EMBEDDING_MODEL: z.string().default("openai/text-embedding-3-small"),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(APP_DEFAULTS.llmTimeoutMs),
  LLM_MAX_RETRIES: z.coerce.number().int().nonnegative().default(APP_DEFAULTS.llmMaxRetries),
  OPENROUTER_API_KEY: optionalString,
  OPENROUTER_BASE_URL: z.string().url().default("https://openrouter.ai/api/v1"),
  OPENAI_API_KEY: optionalString,
  OPENAI_BASE_URL: z.string().url().default("https://api.openai.com/v1"),
  ANTHROPIC_API_KEY: optionalString,
  ANTHROPIC_BASE_URL: z.string().url().default("https://api.anthropic.com"),
  OLLAMA_BASE_URL: z.string().url().default("http://127.0.0.1:11434"),
  CHEAPINFERENCE_API_KEY: optionalString,
  CHEAPINFERENCE_BASE_URL: z.string().url().default("https://www.cheapinference.dev/v1"),
  CUSTOM_LLM_API_KEY: optionalString,
  CUSTOM_LLM_BASE_URL: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().url().optional(),
  ),
  NVD_API_KEY: optionalString,
  LINKEDIN_CLIENT_ID: optionalString,
  LINKEDIN_CLIENT_SECRET: optionalString,
  LINKEDIN_API_VERSION: z.string().regex(/^\d{6}$/).default("202611"),
  FACEBOOK_APP_ID: optionalString,
  FACEBOOK_APP_SECRET: optionalString,
  FACEBOOK_GRAPH_VERSION: z.string().default("v27.0"),
  DAILY_CRON_HOUR: z.coerce.number().int().min(0).max(23).default(APP_DEFAULTS.dailyHour),
  DAILY_CRON_MINUTE: z.coerce.number().int().min(0).max(59).default(APP_DEFAULTS.dailyMinute),
  DAILY_TOPIC_COUNT: z.coerce.number().int().min(1).max(5).default(APP_DEFAULTS.dailyTopicCount).transform(() => 1),
  TOPIC_REPEAT_DAYS: z.coerce.number().int().positive().default(APP_DEFAULTS.topicRepeatDays),
  QUALITY_MINIMUM_SCORE: z.coerce.number().min(0).max(100).default(APP_DEFAULTS.qualityMinimumScore),
  MAX_REVISION_ATTEMPTS: z.coerce.number().int().min(1).max(6).default(APP_DEFAULTS.maxRevisionAttempts),
  WORKFLOW_TIMEOUT_MS: z.coerce.number().int().positive().default(APP_DEFAULTS.workflowTimeoutMs),
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(10 * 1024 * 1024),
});

export type AppEnv = z.infer<typeof envSchema> & {
  telegramAuthorizedUserIds: string[];
};

let cached: AppEnv | null = null;

function parseAuthorizedIds(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  return {
    ...parsed.data,
    telegramAuthorizedUserIds: parseAuthorizedIds(parsed.data.TELEGRAM_AUTHORIZED_USER_IDS),
  };
}

export function getEnv(): AppEnv {
  if (!cached) {
    cached = loadEnv();
  }
  return cached;
}

export function resetEnvCache(): void {
  cached = null;
}

export function isProduction(): boolean {
  return getEnv().NODE_ENV === "production";
}

export function hasLlmCredentials(): boolean {
  const env = getEnv();
  switch (env.DEFAULT_LLM_PROVIDER) {
    case "openrouter":
      return Boolean(env.OPENROUTER_API_KEY);
    case "openai":
      return Boolean(env.OPENAI_API_KEY);
    case "anthropic":
      return Boolean(env.ANTHROPIC_API_KEY);
    case "ollama":
      return Boolean(env.OLLAMA_BASE_URL);
    case "cheapinference":
      return Boolean(env.CHEAPINFERENCE_API_KEY);
    case "custom":
      return Boolean(env.CUSTOM_LLM_BASE_URL);
    default:
      return false;
  }
}

export function hasTelegramConfig(): boolean {
  const env = getEnv();
  return Boolean(env.TELEGRAM_BOT_TOKEN && env.telegramAuthorizedUserIds.length > 0);
}
