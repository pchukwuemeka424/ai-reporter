import "dotenv/config";
import { DelayedError, Worker, type Job } from "bullmq";
import { loadEnv, getEnv } from "../src/config/env";
import { hasLiveTelegramConfig } from "../src/services/settings/settings.service";
import { connectDatabase } from "../src/lib/database/connection";
import { getRedis } from "../src/lib/redis/client";
import { QUEUE_NAMES, getDeadLetterQueue, getPublishQueue } from "../src/lib/queue/queues";
import { syncClientSchedules, syncPublishScheduler } from "../src/lib/queue/schedules";
import { logger } from "../src/lib/logging/logger";
import { enqueueDailyWorkflow, runDailyWorkflow } from "../src/workflows/daily-content/run";
import { pollTelegramUpdates } from "../src/lib/telegram/bot";
import { ensureDefaults, resolveProviderSecret } from "../src/services/settings/settings.service";
import { beatWorkerHeartbeat } from "../src/lib/queue/heartbeat";
import { runRevisionJob } from "../src/services/approvals/revision-job";
import { processScoring } from "../src/services/content/scoring.service";
import {
  findDuePublications,
  publishDuePublication,
  sweepStuckPublications,
} from "../src/services/publishing/publish.service";
import { isAutomationEnabled, markWorkerStopping } from "../src/services/automation/control";
import {
  automationTick,
  initializeAutomation,
  processAutomationJob,
  recoverInterruptedWorkflows,
} from "../src/services/automation/orchestrator";
import { recoverManualJobs } from "../src/services/automation/recovery";
import { withAutomation } from "../src/lib/live/context";
import { notifyChange } from "../src/lib/live/events";
import { ScheduledJob } from "../src/models/ScheduledJob";

async function delayJob(job: Job, token?: string, ms = 5000): Promise<never> {
  await job.moveToDelayed(Date.now() + ms, token);
  throw new DelayedError();
}

async function main() {
  loadEnv();
  await connectDatabase();
  await ensureDefaults();
  await initializeAutomation();
  await syncClientSchedules();
  await syncPublishScheduler();
  const connection = getRedis();
  const env = getEnv();

  const dailyWorker = new Worker(
    QUEUE_NAMES.daily,
    async (job, token) => {
      if (job.data.jobId) {
        const stored = await ScheduledJob.findById(String(job.data.jobId)).select("jobType").lean();
        if (stored?.jobType === "daily-content" && !(await isAutomationEnabled())) {
          await delayJob(job, token);
        }
        await runDailyWorkflow(String(job.data.jobId));
        return;
      }
      if (!(await isAutomationEnabled())) await delayJob(job, token);
      const queued = await enqueueDailyWorkflow({
        clientId: String(job.data.clientId),
        triggeredBy: "schedule",
        deferredDelivery: true,
      });
      // A retried queue entry finds its own failed job. The database limits how often that can run.
      if (!queued.duplicate || (job.attemptsMade > 0 && queued.job.status === "failed")) {
        await runDailyWorkflow(String(queued.job._id));
      }
    },
    { connection, concurrency: 3, lockDuration: 60_000, stalledInterval: 30_000 },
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
    async (job, token) => {
      if (!(await isAutomationEnabled())) await delayJob(job, token);
      await withAutomation(() => runRevisionJob(job.data));
    },
    { connection, concurrency: 2, lockDuration: 60_000, stalledInterval: 30_000 },
  );

  contentWorker.on("failed", (job, error) => {
    logger.error({ err: error, jobId: job?.id }, "Content revision job failed");
  });

  const automationWorker = new Worker(
    QUEUE_NAMES.automation,
    async (job) => {
      if (job.data.tick) {
        await automationTick();
        return;
      }
      if (job.data.automationJobId) await processAutomationJob(String(job.data.automationJobId));
    },
    { connection, concurrency: 6, lockDuration: 60_000, stalledInterval: 30_000 },
  );
  automationWorker.on("failed", (job, error) => {
    logger.error({ err: error, jobId: job?.id }, "Automation worker job failed");
  });

  await beatWorkerHeartbeat();
  notifyChange("Worker");
  const heartbeat = setInterval(() => {
    void beatWorkerHeartbeat().catch((error) => logger.error({ err: error }, "Worker heartbeat failed"));
  }, 15_000);

  const publishWorker = new Worker(
    QUEUE_NAMES.publish,
    async (job) => {
      if (!(await isAutomationEnabled())) return;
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

  let scoringTask: Promise<void> | null = null;
  let stopping = false;
  const scorePendingPosts = () => {
    if (scoringTask || stopping) return;
    scoringTask = (async () => {
      if (!(await isAutomationEnabled())) return { scored: 0, failed: 0 };
      let enabled = true;
      const check = setInterval(() => {
        void isAutomationEnabled().then((value) => { enabled = value; }).catch(() => { enabled = false; });
      }, 1000);
      try {
        return await withAutomation(() =>
          processScoring({ automatic: true, shouldStop: () => stopping || !enabled }),
        );
      } finally {
        clearInterval(check);
      }
    })()
      .then((result) => {
        if (result.scored || result.failed) logger.info(result, "Automatic post scoring finished");
      })
      .catch((error) => logger.error({ err: error }, "Automatic post scoring failed"))
      .finally(() => {
        scoringTask = null;
      });
  };
  scorePendingPosts();
  const scoringInterval = setInterval(scorePendingPosts, 15_000);

  let maintenance: Promise<void> | null = null;
  const maintain = () => {
    if (maintenance || stopping) return;
    maintenance = (async () => {
      await automationTick();
      await recoverManualJobs();
      await recoverInterruptedWorkflows();
    })()
      .catch((error) => logger.error({ err: error }, "Automation maintenance failed"))
      .finally(() => {
        maintenance = null;
      });
  };
  maintain();
  const maintenanceInterval = setInterval(maintain, 30_000);

  logger.info("AI Risk Desk workers started");

  if (env.TELEGRAM_POLLING) {
    let offset = 0;
    let polledToken: string | undefined;
    const loop = async () => {
      if (stopping) return;
      try {
        if (await hasLiveTelegramConfig()) {
          // Update offsets belong to one bot, so start over when the token changes.
          const token = await resolveProviderSecret("telegram");
          if (token !== polledToken) {
            polledToken = token;
            offset = 0;
          }
          offset = await pollTelegramUpdates(offset);
        }
      } catch (error) {
        logger.error({ err: error }, "Telegram polling failed");
      } finally {
        if (!stopping) setTimeout(loop, 1000);
      }
    };
    void loop();
  }

  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    markWorkerStopping();
    clearInterval(scoringInterval);
    clearInterval(heartbeat);
    clearInterval(maintenanceInterval);
    // Give active work a short time to finish; unfinished work is recovered after restart.
    setTimeout(() => process.exit(0), 8000).unref();
    await Promise.all([
      dailyWorker.close(),
      contentWorker.close(),
      publishWorker.close(),
      automationWorker.close(),
    ]);
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((error) => {
  logger.fatal({ err: error }, "Worker process failed to start");
  process.exit(1);
});
