import pino, { type Logger } from "pino";

const level = process.env.LOG_LEVEL ?? "info";

export const logger: Logger = pino({
  level,
  base: {
    service: "cybershield-intelligence",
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
      "TELEGRAM_BOT_TOKEN",
      "AUTH_SECRET",
      "ENCRYPTION_KEY",
      "CRON_SECRET",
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
