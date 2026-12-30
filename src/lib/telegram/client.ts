import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getEnv } from "@/config/env";
import { fetchWithTimeout } from "@/lib/llm/http";
import { resolveProviderSecret } from "@/services/settings/settings.service";
import { logger } from "@/lib/logging/logger";

export function isTelegramBotToken(value: string): boolean {
  return /^\d{6,}:[A-Za-z0-9_-]{20,}$/.test(value.trim());
}

export async function telegramApi<T>(
  method: string,
  body: Record<string, unknown>,
  tokenOverride?: string,
  timeoutMs = 30_000,
): Promise<T> {
  const token = tokenOverride?.trim() || (await resolveProviderSecret("telegram"));
  if (!token) {
    throw new Error("Telegram bot token is not configured");
  }

  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetchWithTimeout(
        `https://api.telegram.org/bot${token}/${method}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
        timeoutMs,
      );
      const payload = (await response.json()) as { ok: boolean; description?: string; result: T };
      if (!payload.ok) {
        logger.error({ method, description: payload.description }, "Telegram API error");
        throw new Error(payload.description || "Telegram API request failed");
      }
      return payload.result;
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : "";
      const retryable = /fetch failed|network|aborted|ECONNRESET|ETIMEDOUT|socket/i.test(message);
      if (!retryable || attempt === 2) break;
      await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Telegram API request failed");
}

export async function isAuthorisedTelegramUser(userId: string | number | undefined): Promise<boolean> {
  if (userId === undefined) return false;
  const { getAuthorizedTelegramUserIds } = await import("@/services/settings/settings.service");
  const ids = await getAuthorizedTelegramUserIds();
  return ids.includes(String(userId));
}

/** Agency admins may approve any client. A client's own approvers may approve only that client. */
export async function canApproveClient(userId: string, clientId: unknown): Promise<boolean> {
  if (await isAuthorisedTelegramUser(userId)) return true;
  const { Client } = await import("@/models/Client");
  const client = await Client.findById(clientId).lean();
  return Boolean(client?.approvers?.includes(userId));
}

export async function isKnownTelegramUser(userId: string): Promise<boolean> {
  if (await isAuthorisedTelegramUser(userId)) return true;
  const { Client } = await import("@/models/Client");
  return Boolean(await Client.exists({ approvers: userId, active: true }));
}

export function signCallback(payload: string): string {
  return createHmac("sha256", getEnv().TELEGRAM_WEBHOOK_SECRET || getEnv().AUTH_SECRET)
    .update(payload)
    .digest("hex")
    .slice(0, 16);
}

// Telegram limits callback_data to 64 bytes.
const shortActions: Record<string, string> = {
  approve: "a",
  edit: "e",
  regenerate: "g",
  reject: "r",
  view_sources: "s",
  edit_text: "t",
  ask_delete: "d",
  delete: "x",
};

export function createCallbackData(action: string, draftId: string, nonce: string): string {
  const code = Object.hasOwn(shortActions, action) ? shortActions[action] : action;
  const payload = `${code}:${draftId}:${nonce}`;
  const data = `${payload}:${signCallback(payload)}`;
  if (Buffer.byteLength(data) > 64) {
    throw new Error("Telegram callback data exceeds 64 bytes");
  }
  return data;
}

export function parseCallbackData(data: string): {
  action: string;
  draftId: string;
  nonce: string;
} | null {
  const parts = data.split(":");
  if (parts.length !== 4) return null;
  const [code, draftId, nonce, signature] = parts;
  const action = Object.entries(shortActions).find(([, short]) => short === code)?.[0] ?? code;
  const payload = `${code}:${draftId}:${nonce}`;
  const expected = signCallback(payload);
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    return null;
  }
  return { action, draftId, nonce };
}

export function newNonce(): string {
  return randomBytes(8).toString("hex");
}

export function verifyWebhookSecret(headerValue: string | null): boolean {
  const secret = getEnv().TELEGRAM_WEBHOOK_SECRET;
  if (!secret) return getEnv().NODE_ENV !== "production";
  return headerValue === secret;
}
