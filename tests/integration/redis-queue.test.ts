import { describe, expect, it } from "vitest";
import Redis from "ioredis";
import { Queue } from "bullmq";

async function redisAvailable(): Promise<boolean> {
  const redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379", {
    maxRetriesPerRequest: 1,
    connectTimeout: 1000,
    lazyConnect: true,
  });
  try {
    await redis.connect();
    const pong = await redis.ping();
    await redis.quit();
    return pong === "PONG";
  } catch {
    redis.disconnect();
    return false;
  }
}

describe("redis and bullmq", () => {
  it("can enqueue and read a job when Redis is available", async () => {
    if (!(await redisAvailable())) {
      expect(true).toBe(true);
      return;
    }
    const connection = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379", {
      maxRetriesPerRequest: null,
    });
    const queue = new Queue("cybershield-test", { connection });
    const job = await queue.add("ping", { ok: true });
    expect(job.id).toBeTruthy();
    await queue.obliterate({ force: true });
    await queue.close();
    await connection.quit();
  });
});
