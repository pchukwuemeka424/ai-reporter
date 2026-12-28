import { redisCommand } from "@/lib/redis/client";
import { logger } from "@/lib/logging/logger";
import { getEnv } from "@/config/env";

export async function rateLimit(options: {
  key: string;
  limit: number;
  windowSeconds: number;
}): Promise<{ allowed: boolean; remaining: number }> {
  try {
    const redisKey = `ratelimit:${options.key}`;
    const count = await redisCommand((redis) => redis.incr(redisKey));
    const ttl = await redisCommand((redis) => redis.ttl(redisKey));
    if (count === 1 || ttl < 0) {
      await redisCommand((redis) => redis.expire(redisKey, options.windowSeconds));
    }
    return {
      allowed: count <= options.limit,
      remaining: Math.max(0, options.limit - count),
    };
  } catch (error) {
    logger.error({ err: error }, "Rate limiter unavailable");
    if (getEnv().NODE_ENV === "production") {
      return { allowed: false, remaining: 0 };
    }
    return { allowed: true, remaining: options.limit };
  }
}
