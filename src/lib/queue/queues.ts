import { Queue, type JobsOptions } from "bullmq";
import { getRedis } from "@/lib/redis/client";

export const QUEUE_NAMES = {
  daily: "daily-content",
  content: "content-revision",
  publish: "publish",
  deadLetter: "dead-letter",
} as const;

const defaultJobOptions: JobsOptions = {
  attempts: 3,
  backoff: { type: "exponential", delay: 5_000 },
  removeOnComplete: 100,
  removeOnFail: 200,
};

function connection() {
  return getRedis();
}

export function getDailyQueue(): Queue {
  return new Queue(QUEUE_NAMES.daily, { connection: connection(), defaultJobOptions });
}

export function getContentQueue(): Queue {
  return new Queue(QUEUE_NAMES.content, { connection: connection(), defaultJobOptions });
}

export function getPublishQueue(): Queue {
  return new Queue(QUEUE_NAMES.publish, {
    connection: connection(),
    defaultJobOptions: { attempts: 1, removeOnComplete: 100, removeOnFail: 200 },
  });
}

export function getDeadLetterQueue(): Queue {
  return new Queue(QUEUE_NAMES.deadLetter, {
    connection: connection(),
    defaultJobOptions: { removeOnComplete: 200, removeOnFail: 200 },
  });
}
