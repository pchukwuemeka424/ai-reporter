import { getRedis } from "@/lib/redis/client";
import { logger } from "@/lib/logging/logger";

export async function acquireLock(key: string, ttlMs: number): Promise<string | null> {
  const token = crypto.randomUUID();
  const result = await getRedis().set(`lock:${key}`, token, "PX", ttlMs, "NX");
  return result === "OK" ? token : null;
}

export async function releaseLock(key: string, token: string): Promise<void> {
  const redis = getRedis();
  await redis.eval(
    'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end',
    1,
    `lock:${key}`,
    token,
  );
}

/** Acquires a short lease that is renewed while the owner is alive and expires soon after a crash. */
export async function acquireRenewableLock(key: string, ttlMs = 90_000): Promise<(() => Promise<void>) | null> {
  const token = await acquireLock(key, ttlMs);
  if (!token) return null;
  const timer = setInterval(() => {
    void getRedis()
      .eval(
        'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("pexpire", KEYS[1], ARGV[2]) else return 0 end',
        1,
        `lock:${key}`,
        token,
        String(ttlMs),
      )
      .catch((error) => logger.warn({ err: error, key }, "Could not renew workflow lock"));
  }, Math.max(1000, Math.floor(ttlMs / 3)));
  timer.unref?.();
  return async () => {
    clearInterval(timer);
    await releaseLock(key, token);
  };
}
