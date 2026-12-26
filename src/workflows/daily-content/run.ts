import { formatInTimeZone } from "date-fns-tz";
import { getEnv, hasTelegramConfig } from "@/config/env";
import { connectDatabase } from "@/lib/database/connection";
import { acquireLock, releaseLock } from "@/lib/queue/locks";
import { logger } from "@/lib/logging/logger";
import { TopicRejectedError, UserError } from "@/lib/errors";
import { loadClientProfile } from "@/lib/clients/scope";
import { isDuplicateTopic } from "@/lib/topics/scoring";
import { ScheduledJob } from "@/models/ScheduledJob";
import { Topic } from "@/models/Topic";
import { WorkflowRun } from "@/models/WorkflowRun";
import { ContentDraft } from "@/models/ContentDraft";
import { Client } from "@/models/Client";
import {
  rankTopicCandidates,
  saveRunnersUp,
  selectCandidate,
  selectEvergreenTopic,
} from "@/services/topics/discovery.service";
import { generateDraftsForTopic } from "@/services/content/content.service";
import { ensureDailyIngestion } from "@/services/research/ingestion.service";
import { ensureDefaults } from "@/services/settings/settings.service";
import { recordWorkflowCost } from "@/services/costs/cost.service";
import { notifyAdministrator, sendDraftForApproval } from "@/lib/telegram/bot";

const MAX_REPLACEMENTS = 4;

async function setStage(workflowId: string, name: string, status: string, error?: string) {
  await WorkflowRun.updateOne(
    { _id: workflowId },
    {
      $set: { currentStage: name, status: status === "failed" ? "failed" : "running" },
      $push: { stages: { name, status, startedAt: new Date(), completedAt: new Date(), error } },
    },
  );
}

interface SelectedTopic {
  _id: unknown;
  title: string;
}

async function notifyDrafts(clientId: string, draftIds: string[], approvers: string[]) {
  if (!hasTelegramConfig() && approvers.length === 0) return;
  const chatIds = [...new Set([...approvers, getEnv().telegramAuthorizedUserIds[0]].filter(Boolean))];
  try {
    const pending = await ContentDraft.find({ clientId, _id: { $in: draftIds }, status: "pending_approval" });
    for (const chatId of chatIds) {
      if (pending.length === 0) {
        await notifyAdministrator(
          chatId,
          "Today's run finished, but no drafts passed the fact-check, safety and quality checks. They can be reworked in Content Studio.",
        );
      }
      for (const draft of pending) {
        await sendDraftForApproval(String(draft._id), chatId);
      }
    }
  } catch (error) {
    logger.error({ err: error }, "Drafts were saved but could not be sent to Telegram");
  }
}

export async function enqueueDailyWorkflow(options: {
  clientId: string;
  triggeredBy: "schedule" | "manual";
  force?: boolean;
}) {
  await connectDatabase();
  await ensureDefaults();
  const profile = await loadClientProfile(options.clientId);
  if (!profile.active) throw new UserError("This client is paused");
  const executionDate = formatInTimeZone(new Date(), profile.timezone, "yyyy-MM-dd");
  const jobKey = options.force
    ? `daily-${options.clientId}-${executionDate}-manual-${Date.now()}`
    : `daily-${options.clientId}-${executionDate}`;

  const existing = await ScheduledJob.findOne({ jobKey });
  if (existing && !options.force) {
    return { duplicate: true, job: existing };
  }

  const job = await ScheduledJob.create({
    clientId: options.clientId,
    jobKey,
    jobType: options.triggeredBy === "manual" ? "manual-rerun" : "daily-content",
    executionDate,
    timezone: profile.timezone,
    status: "queued",
  });

  return { duplicate: false, job, executionDate, timezone: profile.timezone };
}

export async function runDailyWorkflow(jobId: string) {
  await connectDatabase();
  await ensureDefaults();
  const job = await ScheduledJob.findById(jobId);
  if (!job) throw new Error("Scheduled job not found");
  const clientId = String(job.clientId);
  const profile = await loadClientProfile(clientId);
  const env = getEnv();

  const lockToken = await acquireLock(`daily:${clientId}:${job.executionDate}`, env.WORKFLOW_TIMEOUT_MS);
  if (!lockToken) throw new Error("Daily workflow lock is already held");

  const workflow = await WorkflowRun.create({
    clientId,
    executionId: crypto.randomUUID(),
    type: job.jobType === "manual-rerun" ? "manual-rerun" : "daily-content",
    status: "running",
    timezone: job.timezone,
    startedAt: new Date(),
    triggeredBy: job.jobType === "manual-rerun" ? "manual" : "schedule",
    correlationId: job.jobKey,
  });

  job.status = "running";
  job.startedAt = new Date();
  job.workflowRunId = workflow._id;
  await job.save();

  try {
    const workflowId = String(workflow._id);
    await setStage(workflowId, "research-ingestion", "running");
    await ensureDailyIngestion(workflowId);
    const candidates = await rankTopicCandidates(clientId, profile);
    await setStage(workflowId, "topic-selection", "completed");

    const target = profile.dailyTopicCount;
    const draftIds: string[] = [];
    const rejections: string[] = [];
    const draftedTitles: string[] = [];

    const generate = async (topic: SelectedTopic) => {
      await setStage(workflowId, `generate:${topic.title}`, "running");
      try {
        const generated = await generateDraftsForTopic(clientId, String(topic._id), workflowId);
        draftIds.push(...generated.drafts.map((draft) => String(draft._id)));
        draftedTitles.push(topic.title);
        job.topicIds.push(topic._id);
        await job.save();
      } catch (error) {
        if (!(error instanceof TopicRejectedError)) {
          await Topic.updateOne({ _id: topic._id, clientId }, { $set: { status: "discovered" } });
          throw error;
        }
        rejections.push(`${topic.title}: ${error.message}`);
        await setStage(workflowId, `skipped:${topic.title}`, "skipped", error.message);
      }
    };

    let position = 0;
    while (job.topicIds.length < target && position < candidates.length && rejections.length <= MAX_REPLACEMENTS) {
      const candidate = candidates[position];
      position += 1;
      if (isDuplicateTopic(candidate.item.title, draftedTitles)) continue;
      await generate(await selectCandidate(clientId, candidate, workflowId));
    }
    await saveRunnersUp(clientId, candidates.slice(position), workflowId);

    if (job.topicIds.length === 0) {
      const evergreen = await selectEvergreenTopic(clientId, profile, workflowId);
      if (evergreen) await generate(evergreen);
    }
    if (job.topicIds.length === 0) {
      throw new Error(`No topic could be verified. ${rejections.join(" | ")}`.trim());
    }

    workflow.topicIds = job.topicIds;
    workflow.draftIds = draftIds as unknown as typeof workflow.draftIds;
    await workflow.save();
    await notifyDrafts(clientId, draftIds, profile.approvers);

    workflow.status = "completed";
    workflow.completedAt = new Date();
    workflow.currentStage = "completed";
    workflow.estimatedCostUsd = await recordWorkflowCost(String(workflow._id));
    await workflow.save();

    job.status = "completed";
    job.completedAt = new Date();
    await job.save();
    return workflow;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Daily workflow failed";
    logger.error({ err: error, jobId, clientId }, "Daily workflow failed");
    workflow.status = "failed";
    workflow.error = message;
    workflow.completedAt = new Date();
    workflow.estimatedCostUsd = await recordWorkflowCost(String(workflow._id)).catch(() => 0);
    await workflow.save();
    job.status = job.retryCount >= 2 ? "dead_letter" : "failed";
    job.error = message;
    job.retryCount += 1;
    job.completedAt = new Date();
    await job.save();
    const client = await Client.findById(clientId).lean();
    const chatId = client?.approvers?.[0] || env.telegramAuthorizedUserIds[0];
    if (chatId && hasTelegramConfig()) {
      await notifyAdministrator(chatId, `${profile.name} daily workflow failed: ${message}`).catch((notifyError) =>
        logger.error({ err: notifyError }, "Failed to send Telegram failure notice"),
      );
    }
    throw error;
  } finally {
    await releaseLock(`daily:${clientId}:${job.executionDate}`, lockToken);
  }
}
