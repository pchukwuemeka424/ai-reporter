import pino, { type Logger } from "pino";

const level = process.env.LOG_LEVEL ?? "info";

export const logger: Logger = pino({
  level,
  base: {
    service: "ai-risk-desk",
  },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [
      "password",
      "passwordHash",
      "token",
      "authorization",
      "apiKey",
      "OPENROUTER_API_KEY",
      "OPENAI_API_KEY",
      "ANTHROPIC_API_KEY",
      "CHEAPINFERENCE_API_KEY",
      "CUSTOM_LLM_API_KEY",
      "cheapinferenceApiKey",
      "customApiKey",
      "TELEGRAM_BOT_TOKEN",
      "AUTH_SECRET",
      "ENCRYPTION_KEY",
      "smtpPassword",
      "resendApiKey",
      "SMTP_PASSWORD",
      "RESEND_API_KEY",
      "req.headers.authorization",
      "req.headers.cookie",
    ],
    censor: "[redacted]",
  },
});

export function childLogger(bindings: Record<string, unknown>): Logger {
  return logger.child(bindings);
}

export function createCorrelationId(): string {
  return crypto.randomUUID();
}
