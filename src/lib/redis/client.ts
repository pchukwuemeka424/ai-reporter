import Redis from "ioredis";
import { getEnv } from "@/config/env";
import { logger } from "@/lib/logging/logger";

const globalCache = globalThis as typeof globalThis & {
  redisClient?: Redis;
};

export function getRedis(): Redis {
  if (!globalCache.redisClient) {
    const env = getEnv();
    globalCache.redisClient = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
      lazyConnect: false,
    });
    globalCache.redisClient.on("error", (error) => {
      logger.error({ err: error }, "Redis error");
    });
  }
  return globalCache.redisClient;
}

export async function pingRedis(): Promise<boolean> {
  const result = await getRedis().ping();
  return result === "PONG";
}

export async function disconnectRedis(): Promise<void> {
  if (globalCache.redisClient) {
    await globalCache.redisClient.quit();
    globalCache.redisClient = undefined;
  }
}
