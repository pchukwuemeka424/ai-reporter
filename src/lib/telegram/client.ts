import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getEnv } from "@/config/env";
import { fetchWithTimeout } from "@/lib/llm/http";
import { resolveProviderSecret } from "@/services/settings/settings.service";
import { logger } from "@/lib/logging/logger";

export async function telegramApi<T>(method: string, body: Record<string, unknown>): Promise<T> {
  const token = await resolveProviderSecret("telegram");
  if (!token) {
    throw new Error("Telegram bot token is not configured");
  }
  const response = await fetchWithTimeout(
    `https://api.telegram.org/bot${token}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    20_000,
  );
  const payload = (await response.json()) as { ok: boolean; description?: string; result: T };
  if (!payload.ok) {
    logger.error({ method, description: payload.description }, "Telegram API error");
    throw new Error(payload.description || "Telegram API request failed");
  }
  return payload.result;
}

export function isAuthorisedTelegramUser(userId: string | number | undefined): boolean {
  if (userId === undefined) return false;
  return getEnv().telegramAuthorizedUserIds.includes(String(userId));
}

/** Agency admins may approve any client. A client's own approvers may approve only that client. */
export async function canApproveClient(userId: string, clientId: unknown): Promise<boolean> {
  if (isAuthorisedTelegramUser(userId)) return true;
  const { Client } = await import("@/models/Client");
  const client = await Client.findById(clientId).lean();
  return Boolean(client?.approvers?.includes(userId));
}

export async function isKnownTelegramUser(userId: string): Promise<boolean> {
  if (isAuthorisedTelegramUser(userId)) return true;
  const { Client } = await import("@/models/Client");
  return Boolean(await Client.exists({ approvers: userId, active: true }));
}

export function signCallback(payload: string): string {
  return createHmac("sha256", getEnv().TELEGRAM_WEBHOOK_SECRET || getEnv().AUTH_SECRET)
    .update(payload)
    .digest("hex")
    .slice(0, 16);
}

export function createCallbackData(action: string, draftId: string, nonce: string): string {
  const payload = `${action}:${draftId}:${nonce}`;
  return `${payload}:${signCallback(payload)}`;
}

export function parseCallbackData(data: string): {
  action: string;
  draftId: string;
  nonce: string;
} | null {
  const parts = data.split(":");
  if (parts.length !== 4) return null;
  const [action, draftId, nonce, signature] = parts;
  const payload = `${action}:${draftId}:${nonce}`;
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
