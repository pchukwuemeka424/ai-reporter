import { Queue, type JobsOptions } from "bullmq";
import { getRedis } from "@/lib/redis/client";

export const QUEUE_NAMES = {
  daily: "daily-content",
  content: "content-revision",
  publish: "publish",
  automation: "automation",
  deadLetter: "dead-letter",
} as const;

const defaultJobOptions: JobsOptions = {
  attempts: 3,
  backoff: { type: "exponential", delay: 5_000 },
  removeOnComplete: 100,
  removeOnFail: 200,
};

const globalCache = globalThis as typeof globalThis & {
  cybershieldQueues?: Partial<Record<keyof typeof QUEUE_NAMES, Queue>>;
};

function queues() {
  globalCache.cybershieldQueues ??= {};
  return globalCache.cybershieldQueues;
}

function connection() {
  return getRedis();
}

export function getDailyQueue(): Queue {
  const cache = queues();
  cache.daily ??= new Queue(QUEUE_NAMES.daily, { connection: connection(), defaultJobOptions });
  return cache.daily;
}

export function getContentQueue(): Queue {
  const cache = queues();
  cache.content ??= new Queue(QUEUE_NAMES.content, {
    connection: connection(),
    defaultJobOptions: { attempts: 1, removeOnComplete: 100, removeOnFail: 200 },
  });
  return cache.content;
}

export function getPublishQueue(): Queue {
  const cache = queues();
  cache.publish ??= new Queue(QUEUE_NAMES.publish, {
    connection: connection(),
    defaultJobOptions: { attempts: 1, removeOnComplete: 100, removeOnFail: 200 },
  });
  return cache.publish;
}

export function getAutomationQueue(): Queue {
  const cache = queues();
  cache.automation ??= new Queue(QUEUE_NAMES.automation, {
    connection: connection(),
    defaultJobOptions: { attempts: 1, removeOnComplete: true, removeOnFail: true },
  });
  return cache.automation;
}

export function getDeadLetterQueue(): Queue {
  const cache = queues();
  cache.deadLetter ??= new Queue(QUEUE_NAMES.deadLetter, {
    connection: connection(),
    defaultJobOptions: { removeOnComplete: 200, removeOnFail: 200 },
  });
  return cache.deadLetter;
}

/** Hands a claimed daily job to the worker. Manual requests run once; the person decides whether to retry. */
export async function dispatchDailyJob(jobId: string, name: string): Promise<void> {
  const queue = getDailyQueue();
  const existing = await queue.getJob(jobId);
  const state = existing ? await existing.getState() : null;
  if (!existing || state === "failed" || state === "completed" || state === "unknown") {
    if (existing) await existing.remove();
    await queue.add(name, { jobId }, { jobId, attempts: 1 });
  } else if (state === "active") {
    // The previous attempt is still winding down. The database lease keeps this safe.
    await queue.add(name, { jobId }, { jobId: `${jobId}-${Date.now()}`, attempts: 1, delay: 2000 });
  }
}
