import "dotenv/config";
import { Worker } from "bullmq";
import { loadEnv, getEnv, hasTelegramConfig } from "../src/config/env";
import { connectDatabase } from "../src/lib/database/connection";
import { getRedis } from "../src/lib/redis/client";
import { QUEUE_NAMES, getDeadLetterQueue, getPublishQueue } from "../src/lib/queue/queues";
import { syncClientSchedules, syncPublishScheduler } from "../src/lib/queue/schedules";
import { logger } from "../src/lib/logging/logger";
import { enqueueDailyWorkflow, runDailyWorkflow } from "../src/workflows/daily-content/run";
import { pollTelegramUpdates } from "../src/lib/telegram/bot";
import { ensureDefaults } from "../src/services/settings/settings.service";
import { beatWorkerHeartbeat } from "../src/lib/queue/heartbeat";
import { runRevisionJob } from "../src/services/approvals/revision-job";
import {
  findDuePublications,
  publishDuePublication,
  sweepStuckPublications,
} from "../src/services/publishing/publish.service";

async function main() {
  loadEnv();
  await connectDatabase();
  await ensureDefaults();
  await syncClientSchedules();
  await syncPublishScheduler();
  const connection = getRedis();
  const env = getEnv();

  const dailyWorker = new Worker(
    QUEUE_NAMES.daily,
    async (job) => {
      if (job.data.jobId) {
        await runDailyWorkflow(String(job.data.jobId));
        return;
      }
      const queued = await enqueueDailyWorkflow({ clientId: String(job.data.clientId), triggeredBy: "schedule" });
      if (!queued.duplicate) await runDailyWorkflow(String(queued.job._id));
    },
    { connection, concurrency: 3, lockDuration: env.WORKFLOW_TIMEOUT_MS },
  );

  dailyWorker.on("failed", async (job, error) => {
    logger.error({ err: error, jobId: job?.id }, "Daily worker job failed");
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
      await getDeadLetterQueue().add("failed-daily", {
        jobId: job.id,
        error: error.message,
        data: job.data,
      });
    }
  });

  const contentWorker = new Worker(
    QUEUE_NAMES.content,
    async (job) => {
      await runRevisionJob(job.data);
    },
    { connection, concurrency: 2 },
  );

  contentWorker.on("failed", (job, error) => {
    logger.error({ err: error, jobId: job?.id }, "Content revision job failed");
  });

  await beatWorkerHeartbeat();
  const heartbeat = setInterval(() => {
    void beatWorkerHeartbeat().catch((error) => logger.error({ err: error }, "Worker heartbeat failed"));
  }, 15_000);

  const publishWorker = new Worker(
    QUEUE_NAMES.publish,
    async (job) => {
      if (job.data.tick) {
        await sweepStuckPublications();
        const due = await findDuePublications();
        const queue = getPublishQueue();
        for (const item of due) {
          await queue.add("publish-one", { publicationId: String(item._id) });
        }
        return;
      }
      if (job.data.publicationId) {
        await publishDuePublication(String(job.data.publicationId));
      }
    },
    { connection, concurrency: 1 },
  );

  publishWorker.on("failed", (job, error) => {
    logger.error({ err: error, jobId: job?.id }, "Publish worker job failed");
  });

  logger.info("CyberShield workers started");

  if (env.TELEGRAM_POLLING && hasTelegramConfig()) {
    let offset = 0;
    const loop = async () => {
      try {
        offset = await pollTelegramUpdates(offset);
      } catch (error) {
        logger.error({ err: error }, "Telegram polling failed");
      } finally {
        setTimeout(loop, 1000);
      }
    };
    void loop();
  }

  const shutdown = async () => {
    clearInterval(heartbeat);
    await Promise.all([dailyWorker.close(), contentWorker.close(), publishWorker.close()]);
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  logger.fatal({ err: error }, "Worker process failed to start");
  process.exit(1);
});
