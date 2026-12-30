import { beforeEach, describe, expect, it, vi } from "vitest";

const SAVED = "123456789:AAHsavedxxxxxxxxxxxxxxxxx";
const OTHER = "987654321:AAHotherxxxxxxxxxxxxxxxxx";

const state = vi.hoisted(() => ({
  calls: [] as string[],
  heartbeat: "now" as string | null,
  live: true,
  conflict: false,
  seen: new Map<string, Record<string, string>>(),
  onSleep: null as null | (() => Promise<void>),
}));

vi.mock("@/lib/telegram/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/telegram/client")>()),
  telegramApi: async (method: string) => {
    state.calls.push(method);
    if (method === "getMe") return { id: 1, username: "desk_bot" };
    if (method === "getWebhookInfo") return { url: "" };
    if (state.conflict) throw new Error("Conflict: terminated by other getUpdates request");
    return [{ update_id: 1, message: { from: { id: 222, first_name: "Lin" } } }];
  },
}));

vi.mock("@/services/settings/settings.service", () => ({
  resolveProviderSecret: async () => "123456789:AAHsavedxxxxxxxxxxxxxxxxx",
  hasLiveTelegramConfig: async () => state.live,
}));

vi.mock("@/lib/redis/client", () => {
  const redis = {
    get: async () => state.heartbeat,
    hgetall: async (key: string) => state.seen.get(key) ?? {},
    hset: async (key: string, id: string, value: string) => {
      state.seen.set(key, { ...state.seen.get(key), [id]: value });
    },
    expire: async () => 1,
  };
  return { getRedis: () => redis, redisCommand: async (op: (client: typeof redis) => unknown) => op(redis) };
});

vi.mock("@/lib/utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/utils")>()),
  sleep: async () => state.onSleep?.(),
}));

import { discoverTelegramUsers, rememberSeenTelegramUser } from "@/lib/telegram/discover";

describe("telegram discovery alongside the worker", () => {
  beforeEach(() => {
    Object.assign(state, { calls: [], heartbeat: "now", live: true, conflict: false, onSleep: null });
    state.seen.clear();
  });

  it("waits for users recorded by the worker without polling Telegram", async () => {
    state.onSleep = () => rememberSeenTelegramUser({ id: 111, first_name: "Ada" });
    const result = await discoverTelegramUsers(SAVED);
    expect(result.userIds).toEqual(["111"]);
    expect(state.calls).toEqual(["getMe"]);
  });

  it("asks for a message when the worker has seen nobody yet", async () => {
    const result = await discoverTelegramUsers();
    expect(result.userIds).toEqual([]);
    expect(result.hint).toContain("Waiting for a message to @desk_bot");
    expect(result.startUrl).toBe("https://t.me/desk_bot");
    expect(state.calls).toEqual(["getMe"]);
  });

  it("polls directly for an unsaved bot or when the worker is not polling", async () => {
    expect((await discoverTelegramUsers(OTHER)).userIds).toEqual(["222"]);
    state.heartbeat = null;
    expect((await discoverTelegramUsers()).userIds).toEqual(["222"]);
    state.heartbeat = "now";
    state.live = false;
    state.calls = [];
    await discoverTelegramUsers();
    expect(state.calls).toContain("getUpdates");
  });

  it("explains a conflict with another app", async () => {
    state.conflict = true;
    await expect(discoverTelegramUsers(OTHER)).rejects.toThrow(/Another app is reading messages/);
  });
});
