import { formatInTimeZone } from "date-fns-tz";
import { getEnv } from "@/config/env";
import { connectDatabase } from "@/lib/database/connection";
import { acquireLock, releaseLock } from "@/lib/queue/locks";
import { logger } from "@/lib/logging/logger";
import { ScheduledJob } from "@/models/ScheduledJob";
import { WorkflowRun } from "@/models/WorkflowRun";
import { ContentDraft } from "@/models/ContentDraft";
import { discoverAndSelectTopics } from "@/services/topics/discovery.service";
import { generateDraftsForTopic } from "@/services/content/content.service";
import { ensureDefaults, getSettings } from "@/services/settings/settings.service";
import { notifyAdministrator, sendDraftForApproval } from "@/lib/telegram/bot";
import { hasTelegramConfig } from "@/config/env";

async function setStage(workflowId: string, name: string, status: string, error?: string) {
  await WorkflowRun.updateOne(
    { _id: workflowId },
    {
      $set: { currentStage: name, status: status === "failed" ? "failed" : "running" },
      $push: {
        stages: {
          name,
          status,
          startedAt: new Date(),
          completedAt: new Date(),
          error,
        },
      },
    },
  );
}

export async function enqueueDailyWorkflow(options: {
  triggeredBy: "cron" | "manual";
  force?: boolean;
}) {
  await connectDatabase();
  await ensureDefaults();
  const env = getEnv();
  const settings = await getSettings();
  const timezone = settings.timezone || env.APP_TIMEZONE;
  const executionDate = formatInTimeZone(new Date(), timezone, "yyyy-MM-dd");
  const jobKey = options.force
    ? `daily-content:${executionDate}:manual:${Date.now()}`
    : `daily-content:${executionDate}`;

  const existing = await ScheduledJob.findOne({ jobKey });
  if (existing && !options.force) {
    return { duplicate: true, job: existing };
  }

  const job = await ScheduledJob.create({
    jobKey,
    jobType: options.triggeredBy === "manual" ? "manual-rerun" : "daily-content",
    executionDate,
    timezone,
    status: "queued",
  });

  return { duplicate: false, job, executionDate, timezone };
}

export async function runDailyWorkflow(jobId: string) {
  await connectDatabase();
  await ensureDefaults();
  const env = getEnv();
  const job = await ScheduledJob.findById(jobId);
  if (!job) throw new Error("Scheduled job not found");

  const lockToken = await acquireLock(`daily:${job.executionDate}`, env.WORKFLOW_TIMEOUT_MS);
  if (!lockToken) {
    throw new Error("Daily workflow lock is already held");
  }

  const workflow = await WorkflowRun.create({
    executionId: crypto.randomUUID(),
    type: job.jobType === "manual-rerun" ? "manual-rerun" : "daily-content",
    status: "running",
    timezone: job.timezone,
    startedAt: new Date(),
    triggeredBy: job.jobType === "manual-rerun" ? "manual" : "cron",
    correlationId: job.jobKey,
  });

  job.status = "running";
  job.startedAt = new Date();
  job.workflowRunId = workflow._id;
  await job.save();

  try {
    await setStage(String(workflow._id), "research-ingestion", "running");
    const discovery = await discoverAndSelectTopics(String(workflow._id));
    await setStage(String(workflow._id), "topic-selection", "completed");

    const draftIds: string[] = [];
    for (const topic of discovery.selected) {
      await setStage(String(workflow._id), `generate:${topic.title}`, "running");
      const generated = await generateDraftsForTopic(String(topic._id), String(workflow._id));
      if (!generated.facebook || !generated.linkedin) {
        throw new Error("Draft persistence failed");
      }
      draftIds.push(String(generated.facebook._id), String(generated.linkedin._id));
    }

    workflow.topicIds = discovery.selected.map((topic) => topic._id);
    workflow.draftIds = draftIds as unknown as typeof workflow.draftIds;
    await workflow.save();

    if (hasTelegramConfig()) {
      const chatId = env.telegramAuthorizedUserIds[0];
      const pending = await ContentDraft.find({
        _id: { $in: draftIds },
        status: "pending_approval",
      });
      if (pending.length === 0) {
        await notifyAdministrator(
          chatId,
          "Daily workflow finished, but no drafts passed fact-check, safety, and quality gates.",
        );
      }
      for (const draft of pending) {
        await sendDraftForApproval(String(draft._id), chatId);
      }
    }

    workflow.status = "completed";
    workflow.completedAt = new Date();
    workflow.currentStage = "completed";
    await workflow.save();

    job.status = "completed";
    job.completedAt = new Date();
    await job.save();
    return workflow;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Daily workflow failed";
    logger.error({ err: error, jobId }, "Daily workflow failed");
    workflow.status = "failed";
    workflow.error = message;
    workflow.completedAt = new Date();
    await workflow.save();
    job.status = job.retryCount >= 2 ? "dead_letter" : "failed";
    job.error = message;
    job.retryCount += 1;
    job.completedAt = new Date();
    await job.save();
    if (hasTelegramConfig()) {
      await notifyAdministrator(
        env.telegramAuthorizedUserIds[0],
        `CyberShield daily workflow failed: ${message}`,
      ).catch((notifyError) => logger.error({ err: notifyError }, "Failed to send Telegram failure notice"));
    }
    throw error;
  } finally {
    await releaseLock(`daily:${job.executionDate}`, lockToken);
  }
}
