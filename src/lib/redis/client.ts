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

/** BullMQ needs commands to wait for Redis. Request paths must not hang when Redis is down. */
export async function redisCommand<T>(operation: (redis: Redis) => Promise<T>, timeoutMs = 1500): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation(getRedis()),
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Redis timed out")), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function pingRedis(): Promise<boolean> {
  const result = await redisCommand((redis) => redis.ping());
  return result === "PONG";
}

export async function disconnectRedis(): Promise<void> {
  if (globalCache.redisClient) {
    await globalCache.redisClient.quit();
    globalCache.redisClient = undefined;
  }
}
