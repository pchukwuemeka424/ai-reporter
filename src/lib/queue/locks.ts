import { getRedis } from "@/lib/redis/client";

export async function acquireLock(key: string, ttlMs: number): Promise<string | null> {
  const token = crypto.randomUUID();
  const result = await getRedis().set(`lock:${key}`, token, "PX", ttlMs, "NX");
  return result === "OK" ? token : null;
}

export async function releaseLock(key: string, token: string): Promise<void> {
  const redis = getRedis();
  const current = await redis.get(`lock:${key}`);
  if (current === token) {
    await redis.del(`lock:${key}`);
  }
}
