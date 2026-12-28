import { formatInTimeZone } from "date-fns-tz";
import mongoose from "mongoose";
import { DESK_AGENTS } from "@/config/defaults";
import { connectDatabase } from "@/lib/database/connection";
import { readWorkerHeartbeat } from "@/lib/queue/heartbeat";
import { acquireRenewableLock } from "@/lib/queue/locks";
import { recordLiveEvent } from "@/lib/live/events";
import { traceStorage, withAutomation, withTrace } from "@/lib/live/context";
import { AutomationInterruptedError, waitForAutomation } from "@/services/automation/control";
import { logger } from "@/lib/logging/logger";
import { TopicRejectedError, UserError } from "@/lib/errors";
import { loadClientProfile, owned } from "@/lib/clients/scope";
import { isDuplicateTopic } from "@/lib/topics/scoring";
import { AgentRun } from "@/models/AgentRun";
import { ScheduledJob, type ScheduledJobDocument } from "@/models/ScheduledJob";
import { Topic } from "@/models/Topic";
import { WorkflowRun } from "@/models/WorkflowRun";
import { ContentDraft } from "@/models/ContentDraft";
import { Client } from "@/models/Client";
import { selectDeskAssignment } from "@/services/topics/discovery.service";
import { attachSourceLink } from "@/services/topics/evidence.service";
import { generateDraftsForTopic } from "@/services/content/content.service";
import { ensureDailyIngestion } from "@/services/research/ingestion.service";
import { ensureDefaults, getAuthorizedTelegramUserIds, hasLiveTelegramConfig } from "@/services/settings/settings.service";
import { recordWorkflowCost } from "@/services/costs/cost.service";
import { notifyAdministrator, sendDraftForApproval } from "@/lib/telegram/bot";

const MAX_REPLACEMENTS = 4;
const TOPIC_JOB = "manual-topic";
/** Desk runs and chosen-topic runs share a queue but never block or replace each other. */
const DESK_JOBS = { jobType: { $ne: TOPIC_JOB } };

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

async function notifyDrafts(clientId: string, draftIds: string[], approvers: string[], label = "Today's run") {
  if (!(await hasLiveTelegramConfig()) && approvers.length === 0) return;
  const agencyIds = await getAuthorizedTelegramUserIds();
  const chatIds = [...new Set([...approvers, agencyIds[0]].filter(Boolean))];
  try {
    const pending = await ContentDraft.find({ clientId, _id: { $in: draftIds }, status: "pending_approval" });
    for (const chatId of chatIds) {
      if (pending.length === 0) {
        await notifyAdministrator(
          chatId,
          `${label} finished, but no drafts passed the fact-check, safety and quality checks. They can be reworked in Content Studio.`,
        );
      }
      for (const draft of pending) {
        await sendDraftForApproval(String(draft._id), chatId);
        await recordLiveEvent({
          clientId,
          workflowRunId: draft.workflowRunId ? String(draft.workflowRunId) : undefined,
          from: "editorial-quality",
          to: "telegram",
          platform: draft.platform,
          topic: draft.title ?? undefined,
          status: "completed",
          summary: `Sent to Telegram for approval: ${draft.title || "Draft"}`,
        });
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
  deferredDelivery?: boolean;
  executionDate?: string;
}) {
  await connectDatabase();
  await ensureDefaults();
  const profile = await loadClientProfile(options.clientId);
  if (!profile.active) throw new UserError("This client is paused");
  const executionDate = options.executionDate ?? formatInTimeZone(new Date(), profile.timezone, "yyyy-MM-dd");
  const jobKey = options.force
    ? `daily-${options.clientId}-${executionDate}-manual-${Date.now()}`
    : `daily-${options.clientId}-${executionDate}`;

  const existing = await ScheduledJob.findOne({ jobKey });
  if (existing && !options.force) {
    return { duplicate: true, job: existing };
  }

  if (options.force) {
    const running = await ScheduledJob.findOne({
      clientId: options.clientId,
      executionDate,
      status: "running",
      ...DESK_JOBS,
    }).sort({ createdAt: -1 });
    if (running) return { duplicate: true, job: running };
    await ScheduledJob.updateMany(
      { clientId: options.clientId, executionDate, status: "queued", ...DESK_JOBS },
      { $set: { status: "failed", error: "Superseded by a newer run", completedAt: new Date() } },
    );
  }

  const job = await ScheduledJob.create({
    clientId: options.clientId,
    jobKey,
    jobType: options.triggeredBy === "manual" ? "manual-rerun" : "daily-content",
    executionDate,
    timezone: profile.timezone,
    status: "queued",
    metadata: options.deferredDelivery ? { deferredDelivery: true } : {},
  });

  return { duplicate: false, job, executionDate, timezone: profile.timezone };
}

async function findTopicJob(clientId: string, topicId: string) {
  return ScheduledJob.findOne({ clientId, jobType: TOPIC_JOB, "metadata.topicId": topicId }).sort({ createdAt: -1 });
}

/** Queues posts for one topic a person chose. Pressing Generate twice returns the same job. */
export async function enqueueTopicWorkflow(options: { clientId: string; topicId: string; sourceUrl?: string }) {
  await connectDatabase();
  await ensureDefaults();
  if (!mongoose.isValidObjectId(options.topicId)) throw new UserError("Topic not found", 404);
  const profile = await loadClientProfile(options.clientId);
  if (!profile.active) throw new UserError("This client is paused");
  const topic = owned(await Topic.findOne({ _id: options.topicId, clientId: options.clientId }), "Topic not found");
  if (["drafted", "published"].includes(topic.status)) throw new UserError("Posts already exist for this topic", 409);
  if (topic.status === "archived") throw new UserError("This topic is archived");

  const latest = await findTopicJob(options.clientId, options.topicId);
  if (latest && ["queued", "running"].includes(latest.status)) return { duplicate: true, job: latest };

  const source = options.sourceUrl ? await attachSourceLink(options.sourceUrl) : null;
  const attempt = await ScheduledJob.countDocuments({ jobType: TOPIC_JOB, "metadata.topicId": options.topicId });
  let job;
  try {
    job = await ScheduledJob.create({
      clientId: options.clientId,
      // The attempt number makes two simultaneous clicks collide on the unique key.
      jobKey: `topic-${options.topicId}-${attempt + 1}`,
      jobType: TOPIC_JOB,
      executionDate: formatInTimeZone(new Date(), profile.timezone, "yyyy-MM-dd"),
      timezone: profile.timezone,
      status: "queued",
      metadata: { topicId: options.topicId },
    });
  } catch (error) {
    const running = (error as { code?: number }).code === 11000 ? await findTopicJob(options.clientId, options.topicId) : null;
    if (running) return { duplicate: true, job: running };
    throw error;
  }
  await Topic.updateOne(
    { _id: topic._id, clientId: options.clientId },
    {
      $set: { status: "selected", origin: "manual" },
      $unset: { skipReason: 1 },
      ...(source ? { $addToSet: { sourceIds: source._id, sourceUrls: source.url } } : {}),
    },
  );
  return { duplicate: false, job };
}

/** What the Studio shows while a chosen topic is being written. */
export async function topicJobStatus(clientId: string, topicId: string) {
  await connectDatabase();
  if (!mongoose.isValidObjectId(topicId)) throw new UserError("Topic not found", 404);
  owned(await Topic.exists({ _id: topicId, clientId }), "Topic not found");
  const job = await findTopicJob(clientId, topicId);
  if (!job) return { status: "idle" as const };
  const running = job.status === "running" && job.workflowRunId;
  const [agentRun, heartbeat] = await Promise.all([
    running ? AgentRun.findOne({ workflowRunId: job.workflowRunId }).sort({ createdAt: -1 }).select("agentName").lean() : null,
    job.status === "queued" ? readWorkerHeartbeat().catch(() => null) : null,
  ]);
  return {
    status: job.status,
    error: job.error ?? undefined,
    /** The evidence was too weak, so another source link may fix it. */
    needsSource: job.status === "failed" && Boolean(job.metadata?.rejected),
    step: DESK_AGENTS.find((agent) => agent.key === agentRun?.agentName)?.label,
    workerOffline: job.status === "queued" && !heartbeat,
    draftIds: (job.metadata?.draftIds ?? []) as string[],
  };
}

type TopicJob = mongoose.HydratedDocument<Omit<ScheduledJobDocument, "_id">>;

/** Writes the chosen topic only. Weak evidence ends the run with a reason and never swaps in another topic. */
async function runTopicWorkflow(job: TopicJob) {
  return withTrace(
    { workflowType: "manual-topic", current: { from: "editor", summary: "Editor selected a topic" } },
    () => executeTopicWorkflow(job),
  );
}

async function executeTopicWorkflow(job: TopicJob) {
  const clientId = String(job.clientId);
  const topicId = String(job.metadata?.topicId ?? "");
  const profile = await loadClientProfile(clientId);
  const topic = owned(await Topic.findOne({ _id: topicId, clientId }), "Topic not found");
  if (["drafted", "published"].includes(topic.status)) {
    job.status = "completed";
    job.completedAt = new Date();
    await job.save();
    return null;
  }

  const lockKey = `topic:${clientId}:${topicId}`;
  const releaseTopicLock = await acquireRenewableLock(lockKey);
  if (!releaseTopicLock) throw new Error("This topic is already being written");

  const workflow = await WorkflowRun.create({
    clientId,
    executionId: crypto.randomUUID(),
    type: TOPIC_JOB,
    status: "running",
    timezone: job.timezone,
    startedAt: new Date(),
    triggeredBy: "manual",
    correlationId: job.jobKey,
  });
  const workflowId = String(workflow._id);

  try {
    const topicTrace = traceStorage.getStore();
    if (topicTrace) topicTrace.topic = topic.title;
    job.status = "running";
    job.startedAt = new Date();
    job.workflowRunId = workflow._id;
    await job.save();
    await setStage(workflowId, `generate:${topic.title}`, "running");

    const generated = await generateDraftsForTopic(clientId, topicId, workflowId);
    const draftIds = generated.drafts.map((draft) => String(draft._id));
    await notifyDrafts(clientId, draftIds, profile.approvers, `The run for "${topic.title}"`);

    await WorkflowRun.updateOne(
      { _id: workflowId },
      { $set: { status: "completed", currentStage: "completed", completedAt: new Date(), topicIds: [topic._id], draftIds } },
    );
    job.status = "completed";
    job.completedAt = new Date();
    job.topicIds.push(topic._id);
    job.set("metadata", { topicId, draftIds });
    await job.save();
  } catch (error) {
    const rejected = error instanceof TopicRejectedError;
    const message =
      error instanceof Error && error.name === "ZodError"
        ? "The model returned an unexpected format. Try again."
        : error instanceof Error
          ? error.message
          : "The posts could not be written";
    if (!rejected) logger.error({ err: error, topicId, clientId }, "Chosen topic run failed");
    await WorkflowRun.updateOne(
      { _id: workflowId },
      { $set: { status: "failed", error: message, completedAt: new Date(), topicIds: [topic._id] } },
    );
    job.status = "failed";
    job.error = message;
    job.completedAt = new Date();
    job.set("metadata", { topicId, rejected });
    await job.save();
    if (!rejected) throw error;
  } finally {
    await recordWorkflowCost(workflowId).catch(() => 0);
    await releaseTopicLock();
  }
  return WorkflowRun.findById(workflowId);
}

export async function runDailyWorkflow(jobId: string) {
  await connectDatabase();
  const job = await ScheduledJob.findById(jobId).select("jobType metadata clientId").lean();
  const automated = job?.jobType === "daily-content";
  const execute = () => executeDailyWorkflow(jobId);
  return automated ? withAutomation(execute) : withAutomation(execute, false);
}

async function executeDailyWorkflow(jobId: string) {
  await connectDatabase();
  await ensureDefaults();
  const job = await ScheduledJob.findById(jobId);
  if (!job) throw new Error("Scheduled job not found");
  if (
    job.status === "completed" ||
    job.status === "dead_letter" ||
    job.error === "Superseded by a newer run" ||
    job.error === "Another workflow run is already in progress"
  ) {
    return null;
  }
  if (job.jobType === TOPIC_JOB) return runTopicWorkflow(job);
  const clientId = String(job.clientId);
  const profile = await loadClientProfile(clientId);
  await waitForAutomation();
  const lockKey = `daily:${clientId}:${job.executionDate}`;
  const releaseDailyLock = await acquireRenewableLock(lockKey);
  if (!releaseDailyLock) {
    const running = await ScheduledJob.findOne({
      clientId,
      executionDate: job.executionDate,
      status: "running",
      _id: { $ne: job._id },
      ...DESK_JOBS,
    });
    if (running) {
      job.status = "failed";
      job.error = "Another workflow run is already in progress";
      job.completedAt = new Date();
      await job.save();
      return running.workflowRunId ? WorkflowRun.findById(running.workflowRunId) : null;
    }
    throw new Error("Daily workflow lock is already held");
  }

  // Recover topics whose drafts were saved just before an interruption.
  const previousWorkflows = await WorkflowRun.find({ clientId, correlationId: job.jobKey }).select("_id status").lean();
  if (previousWorkflows.length) {
    const previousIds = previousWorkflows.map((item) => item._id);
    const savedDrafts = await ContentDraft.find({ clientId, workflowRunId: { $in: previousIds }, revisionNumber: 1 })
      .select("topicId")
      .lean();
    const known = new Set(job.topicIds.map(String));
    for (const draft of savedDrafts) {
      if (!known.has(String(draft.topicId))) {
        job.topicIds.push(draft.topicId);
        known.add(String(draft.topicId));
      }
    }
    await WorkflowRun.updateMany(
      { _id: { $in: previousIds }, status: "running" },
      { $set: { status: "failed", error: "Interrupted; recovered by a later attempt", completedAt: new Date() } },
    );
  }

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

  const workflowId = String(workflow._id);
  try {
   await withTrace(
    {
      workflowRunId: workflowId,
      workflowType: workflow.type,
      current: { from: job.jobType === "manual-rerun" ? "editor" : "scheduler", summary: "Start daily content workflow" },
    },
    async () => {
    await setStage(workflowId, "research-ingestion", "running");
    await recordLiveEvent({
      clientId, workflowRunId: workflowId, from: job.jobType === "manual-rerun" ? "editor" : "scheduler",
      to: "ingestion", status: "running", summary: "Collecting research for today's posts",
    });
    await ensureDailyIngestion(workflowId).catch(() => undefined);
    await recordLiveEvent({
      clientId, workflowRunId: workflowId, from: "scheduler",
      to: "ingestion", status: "completed", summary: "Research collection finished",
    });
    const trace = traceStorage.getStore();
    if (trace) trace.current = { from: "ingestion", summary: "Recent research is available for topic selection" };
    await setStage(workflowId, "assignment", "running");

    const target = profile.dailyTopicCount;
    const previousDrafts = job.topicIds.length
      ? await ContentDraft.find({ clientId, topicId: { $in: job.topicIds }, revisionNumber: 1 }).select("_id").lean()
      : [];
    const draftIds: string[] = previousDrafts.map((draft) => String(draft._id));
    const rejections: string[] = [];
    const draftedTitles: string[] = job.topicIds.length
      ? (await Topic.find({ _id: { $in: job.topicIds } }).select("title").lean()).map((topic) => topic.title)
      : [];

    const generate = async (topic: SelectedTopic) => {
      await waitForAutomation();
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

    let attempts = 0;
    while (job.topicIds.length < target && attempts <= MAX_REPLACEMENTS + target) {
      await waitForAutomation();
      attempts += 1;
      const assignment = await selectDeskAssignment(clientId, profile, workflowId, draftedTitles);
      if (!assignment) {
        rejections.push("Assignment editor could not originate a fresh issue");
        continue;
      }
      if (isDuplicateTopic(assignment.title, draftedTitles)) continue;
      await generate(assignment);
    }
    await setStage(workflowId, "topic-selection", "completed");

    if (job.topicIds.length === 0) {
      throw new Error(`No desk assignment could be verified. ${rejections.join(" | ")}`.trim());
    }

    workflow.topicIds = job.topicIds;
    workflow.draftIds = draftIds as unknown as typeof workflow.draftIds;
    await workflow.save();
    if (!job.metadata?.deferredDelivery) {
      await waitForAutomation();
      await notifyDrafts(clientId, draftIds, profile.approvers);
    }

    workflow.status = "completed";
    workflow.completedAt = new Date();
    workflow.currentStage = "completed";
    workflow.estimatedCostUsd = await recordWorkflowCost(String(workflow._id));
    await workflow.save();

    job.status = "completed";
    job.completedAt = new Date();
    job.error = undefined;
    await job.save();
    });
    return workflow;
  } catch (error) {
    const interrupted = error instanceof AutomationInterruptedError;
    const message =
      error instanceof Error
        ? error.name === "ZodError"
          ? "The model returned an unexpected format. Run the workflow again."
          : error.message
        : "Daily workflow failed";
    logger.error({ err: error, jobId, clientId }, "Daily workflow failed");
    workflow.status = "failed";
    workflow.error = message;
    workflow.completedAt = new Date();
    workflow.estimatedCostUsd = await recordWorkflowCost(String(workflow._id)).catch(() => 0);
    await workflow.save();
    job.status = interrupted ? "queued" : job.retryCount >= 2 ? "dead_letter" : "failed";
    job.error = message;
    if (!interrupted) job.retryCount += 1;
    job.completedAt = new Date();
    await job.save();
    const client = await Client.findById(clientId).lean();
    const agencyIds = await getAuthorizedTelegramUserIds();
    const chatId = client?.approvers?.[0] || agencyIds[0];
    if (!interrupted && chatId && (await hasLiveTelegramConfig())) {
      await notifyAdministrator(chatId, `${profile.name} daily workflow failed: ${message}`).catch((notifyError) =>
        logger.error({ err: notifyError }, "Failed to send Telegram failure notice"),
      );
    }
    throw error;
  } finally {
    await releaseDailyLock();
  }
}
