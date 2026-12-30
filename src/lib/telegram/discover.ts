import { createHash } from "node:crypto";
import { getEnv } from "@/config/env";
import { UserError } from "@/lib/errors";
import { logger } from "@/lib/logging/logger";
import { readWorkerHeartbeat } from "@/lib/queue/heartbeat";
import { redisCommand } from "@/lib/redis/client";
import { isTelegramBotToken, telegramApi } from "@/lib/telegram/client";
import { sleep } from "@/lib/utils";
import { hasLiveTelegramConfig, resolveProviderSecret } from "@/services/settings/settings.service";

const SEEN_TTL_SECONDS = 7 * 24 * 60 * 60;
const WORKER_WAIT_ATTEMPTS = 10;
const WORKER_WAIT_INTERVAL_MS = 1000;

export interface TelegramDiscoveredUser {
  id: string;
  name: string;
  username?: string;
}

export interface TelegramDiscoverResult {
  bot: { id: string; username?: string; name: string };
  users: TelegramDiscoveredUser[];
  userIds: string[];
  hint: string;
  startUrl?: string;
}

interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
}

interface TelegramChat {
  id: number;
  type?: string;
  first_name?: string;
  last_name?: string;
  username?: string;
  title?: string;
}

interface TelegramUpdate {
  update_id: number;
  message?: { from?: TelegramUser; chat?: TelegramChat };
  edited_message?: { from?: TelegramUser; chat?: TelegramChat };
  callback_query?: { from?: TelegramUser; message?: { chat?: TelegramChat } };
  my_chat_member?: { from?: TelegramUser; chat?: TelegramChat };
}

function seenKey(token: string) {
  return `telegram:seen:${createHash("sha256").update(token).digest("hex").slice(0, 24)}`;
}

function displayName(user: { first_name?: string; last_name?: string; username?: string; title?: string; id: number | string }) {
  const full = [user.first_name, user.last_name].filter(Boolean).join(" ").trim();
  return full || user.username || user.title || String(user.id);
}

function addUser(
  users: Map<string, TelegramDiscoveredUser>,
  person: TelegramUser | undefined,
  chat?: TelegramChat,
) {
  if (person && !person.is_bot) {
    users.set(String(person.id), {
      id: String(person.id),
      name: displayName(person),
      username: person.username,
    });
  }
  if (chat?.type === "private" && chat.id > 0) {
    const id = String(chat.id);
    if (!users.has(id)) {
      users.set(id, {
        id,
        name: displayName({ ...chat, id: chat.id }),
        username: chat.username,
      });
    }
  }
}

export function collectTelegramUsers(updates: TelegramUpdate[]): TelegramDiscoveredUser[] {
  const users = new Map<string, TelegramDiscoveredUser>();
  for (const update of updates) {
    addUser(users, update.message?.from, update.message?.chat);
    addUser(users, update.edited_message?.from, update.edited_message?.chat);
    addUser(users, update.callback_query?.from, update.callback_query?.message?.chat);
    addUser(users, update.my_chat_member?.from, update.my_chat_member?.chat);
  }
  return [...users.values()];
}

export async function rememberSeenTelegramUser(
  user: {
    id: string | number;
    first_name?: string;
    last_name?: string;
    username?: string;
  },
  tokenOverride?: string,
): Promise<void> {
  try {
    const token = tokenOverride?.trim() || (await resolveProviderSecret("telegram"));
    if (!token) return;
    const payload = JSON.stringify({
      id: String(user.id),
      name: displayName({ ...user, id: user.id }),
      username: user.username,
    } satisfies TelegramDiscoveredUser);
    await redisCommand(async (redis) => {
      const key = seenKey(token);
      await redis.hset(key, String(user.id), payload);
      await redis.expire(key, SEEN_TTL_SECONDS);
    });
  } catch (error) {
    logger.error({ err: error }, "Could not remember a Telegram user");
  }
}

async function readSeenUsers(token: string): Promise<TelegramDiscoveredUser[]> {
  try {
    const rows = await redisCommand((redis) => redis.hgetall(seenKey(token)));
    return Object.values(rows ?? {})
      .map((value) => {
        try {
          return JSON.parse(value) as TelegramDiscoveredUser;
        } catch {
          return null;
        }
      })
      .filter((value): value is TelegramDiscoveredUser => Boolean(value?.id));
  } catch {
    return [];
  }
}

async function peekUpdates(token: string): Promise<TelegramUpdate[]> {
  let lastError: unknown;
  try {
    const webhook = await telegramApi<{ url?: string }>("getWebhookInfo", {}, token);
    if (webhook.url) {
      await telegramApi("deleteWebhook", { drop_pending_updates: false }, token);
    }
  } catch (error) {
    logger.error({ err: error }, "Could not clear the Telegram webhook before reading users");
  }

  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const updates = await telegramApi<TelegramUpdate[]>(
        "getUpdates",
        { timeout: 15, limit: 100 },
        token,
        25_000,
      );
      logger.info({ updateCount: updates.length }, "Telegram user lookup read updates");
      return updates;
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : "";
      if (!/conflict|terminated by other getUpdates|webhook/i.test(message) || attempt === 3) break;
      await sleep(400 * (attempt + 1));
    }
  }
  if (lastError) {
    logger.error({ err: lastError }, "Telegram getUpdates lookup failed");
    throw lastError instanceof Error ? lastError : new Error("Could not read Telegram updates");
  }
  return [];
}

/** Telegram allows one getUpdates reader per bot, so leave polling to the worker when it owns this bot. */
async function isPolledByWorker(token: string, savedToken: string | undefined): Promise<boolean> {
  if (!savedToken || token !== savedToken.trim() || !getEnv().TELEGRAM_POLLING) return false;
  try {
    return Boolean(await readWorkerHeartbeat()) && (await hasLiveTelegramConfig());
  } catch {
    return false;
  }
}

/** The worker records everyone who messages the bot. Wait briefly for the first one. */
async function waitForSeenUsers(token: string): Promise<void> {
  for (let attempt = 0; attempt < WORKER_WAIT_ATTEMPTS; attempt += 1) {
    if ((await readSeenUsers(token)).length) return;
    await sleep(WORKER_WAIT_INTERVAL_MS);
  }
}

export async function discoverTelegramUsers(rawToken?: string): Promise<TelegramDiscoverResult> {
  const provided = rawToken?.trim();
  const savedToken = await resolveProviderSecret("telegram");
  const token = provided || savedToken;
  if (!token) {
    throw new UserError("Enter a Telegram bot token first.");
  }
  if (!isTelegramBotToken(token)) {
    throw new UserError("That Telegram bot token does not look valid.");
  }

  let bot: { id: number; username?: string; first_name?: string };
  try {
    bot = await telegramApi("getMe", {}, token);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Telegram rejected this token";
    throw new UserError(message === "Unauthorized" ? "Telegram rejected this bot token." : message);
  }

  let updates: TelegramUpdate[] = [];
  if (await isPolledByWorker(token, savedToken)) {
    await waitForSeenUsers(token);
  } else {
    try {
      updates = await peekUpdates(token);
    } catch (error) {
      const seen = await readSeenUsers(token);
      if (seen.length === 0) {
        const message = error instanceof Error ? error.message : "Could not read Telegram users";
        if (/conflict|terminated by other getUpdates/i.test(message)) {
          throw new UserError("Another app is reading messages for this bot. Stop it or enter your user ID manually. Retrying…");
        }
        throw new UserError(message === "fetch failed" ? "Could not reach Telegram. Retrying…" : message);
      }
    }
  }
  const seen = await readSeenUsers(token);
  const users = new Map<string, TelegramDiscoveredUser>();
  for (const user of [...seen, ...collectTelegramUsers(updates)]) {
    users.set(user.id, user);
  }
  for (const user of collectTelegramUsers(updates)) {
    await rememberSeenTelegramUser(
      {
        id: user.id,
        first_name: user.name,
        username: user.username,
      },
      token,
    );
  }

  const list = [...users.values()];
  const handle = bot.username ? `@${bot.username}` : bot.first_name || "your bot";
  logger.info({ updateCount: updates.length, userCount: list.length }, "Telegram discover finished");
  return {
    bot: { id: String(bot.id), username: bot.username, name: bot.first_name || handle },
    users: list,
    userIds: list.map((user) => user.id),
    startUrl: bot.username ? `https://t.me/${bot.username}` : undefined,
    hint: list.length
      ? `Filled authorized user ID${list.length === 1 ? "" : "s"} from ${handle}.`
      : `Waiting for a message to ${handle}. Open the bot, tap Start, and the authorized user ID will fill in automatically.`,
  };
}
