import { formatInTimeZone } from "date-fns-tz";
import { getEnv, hasTelegramConfig } from "@/config/env";
import { connectDatabase } from "@/lib/database/connection";
import { acquireLock, releaseLock } from "@/lib/queue/locks";
import { logger } from "@/lib/logging/logger";
import { TopicRejectedError } from "@/lib/errors";
import { isDuplicateTopic } from "@/lib/topics/scoring";
import { ScheduledJob } from "@/models/ScheduledJob";
import { Topic } from "@/models/Topic";
import { WorkflowRun } from "@/models/WorkflowRun";
import { ContentDraft } from "@/models/ContentDraft";
import {
  rankTopicCandidates,
  saveRunnersUp,
  selectCandidate,
  selectEvergreenTopic,
} from "@/services/topics/discovery.service";
import { generateDraftsForTopic } from "@/services/content/content.service";
import { ensureDefaults, getSettings } from "@/services/settings/settings.service";
import { notifyAdministrator, sendDraftForApproval } from "@/lib/telegram/bot";

/** Extra candidates to try when earlier ones fail verification. */
const MAX_REPLACEMENTS = 4;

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

interface SelectedTopic {
  _id: unknown;
  title: string;
}

/** A Telegram outage must not fail a run whose drafts are already saved. */
async function notifyDrafts(draftIds: string[]) {
  if (!hasTelegramConfig()) return;
  const chatId = getEnv().telegramAuthorizedUserIds[0];
  try {
    const pending = await ContentDraft.find({ _id: { $in: draftIds }, status: "pending_approval" });
    if (pending.length === 0) {
      await notifyAdministrator(
        chatId,
        "Daily workflow finished, but no drafts passed the fact-check, safety and quality checks. They can be reworked in Content Studio.",
      );
    }
    for (const draft of pending) {
      await sendDraftForApproval(String(draft._id), chatId);
    }
  } catch (error) {
    logger.error({ err: error }, "Drafts were saved but could not be sent to Telegram");
  }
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
    const workflowId = String(workflow._id);
    await setStage(workflowId, "research-ingestion", "running");
    const candidates = await rankTopicCandidates(workflowId);
    await setStage(workflowId, "topic-selection", "completed");

    const settings = await getSettings();
    const target = settings.dailyTopicCount ?? 1;
    const draftIds: string[] = [];
    const rejections: string[] = [];
    const draftedTitles: string[] = [];

    const generate = async (topic: SelectedTopic) => {
      await setStage(workflowId, `generate:${topic.title}`, "running");
      try {
        const generated = await generateDraftsForTopic(String(topic._id), workflowId);
        draftIds.push(String(generated.facebook._id), String(generated.linkedin._id));
        draftedTitles.push(topic.title);
        job.topicIds.push(topic._id);
        await job.save();
      } catch (error) {
        if (!(error instanceof TopicRejectedError)) {
          // Not the topic's fault, so leave it available for the next attempt.
          await Topic.updateOne({ _id: topic._id }, { $set: { status: "discovered" } });
          throw error;
        }
        rejections.push(`${topic.title}: ${error.message}`);
        await setStage(workflowId, `skipped:${topic.title}`, "skipped", error.message);
      }
    };

    let position = 0;
    while (
      job.topicIds.length < target &&
      position < candidates.length &&
      rejections.length <= MAX_REPLACEMENTS
    ) {
      const candidate = candidates[position];
      position += 1;
      if (isDuplicateTopic(candidate.item.title, draftedTitles)) continue;
      await generate(await selectCandidate(candidate, workflowId));
    }
    await saveRunnersUp(candidates.slice(position), workflowId);

    if (job.topicIds.length === 0) {
      const evergreen = await selectEvergreenTopic(workflowId);
      if (evergreen) await generate(evergreen);
    }
    if (job.topicIds.length === 0) {
      throw new Error(`No topic could be verified. ${rejections.join(" | ")}`.trim());
    }

    workflow.topicIds = job.topicIds;
    workflow.draftIds = draftIds as unknown as typeof workflow.draftIds;
    await workflow.save();
    await notifyDrafts(draftIds);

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
