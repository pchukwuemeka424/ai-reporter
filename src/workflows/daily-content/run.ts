import { formatInTimeZone } from "date-fns-tz";
import mongoose from "mongoose";
import { DESK_AGENTS } from "@/config/defaults";
import { connectDatabase } from "@/lib/database/connection";
import { readWorkerHeartbeat } from "@/lib/queue/heartbeat";
import { recordLiveEvent } from "@/lib/live/events";
import { traceStorage, withAutomation, withTrace } from "@/lib/live/context";
import { AutomationInterruptedError, isControlError, waitForAutomation } from "@/services/automation/control";
import { logger } from "@/lib/logging/logger";
import { DateTakenError, GenerationRejectedError, TopicRejectedError, UserError } from "@/lib/errors";
import { loadClientProfile, owned } from "@/lib/clients/scope";
import { dailyKeyFor, isCalendarDate, shiftDate } from "@/lib/content/post-state";
import { AgentRun } from "@/models/AgentRun";
import { ScheduledJob } from "@/models/ScheduledJob";
import { Topic } from "@/models/Topic";
import { WorkflowRun } from "@/models/WorkflowRun";
import { ContentDraft } from "@/models/ContentDraft";
import { Client } from "@/models/Client";
import { selectDeskAssignment } from "@/services/topics/discovery.service";
import { attachSourceLink } from "@/services/topics/evidence.service";
import { generateDraftForTopic } from "@/services/content/content.service";
import { assertDailyPostsMigrated } from "@/services/content/daily-migration";
import { ensureDailyIngestion } from "@/services/research/ingestion.service";
import { ensureDefaults, getAuthorizedTelegramUserIds, hasLiveTelegramConfig } from "@/services/settings/settings.service";
import { recordWorkflowCost } from "@/services/costs/cost.service";
import { notifyAdministrator, sendDraftForApproval } from "@/lib/telegram/bot";

const TOPIC_JOB = "manual-topic";
export const MAX_AUTOMATIC_ATTEMPTS = 3;
export const MAX_MANUAL_RETRIES = 3;
export const MAX_TOPICS_PER_ATTEMPT = 2;
const LEASE_MS = 2 * 60_000;
const MAX_DAYS_AHEAD = 90;

type Job = InstanceType<typeof ScheduledJob>;

export interface EnqueueResult {
  duplicate: boolean;
  job: Job;
  executionDate: string;
  timezone: string;
  reason?: "exists" | "deleted" | "in_progress" | "already_run";
}

export function dailyJobKey(clientId: string, date: string): string {
  return `daily-${clientId}-${date}`;
}

function today(timezone: string): string {
  return formatInTimeZone(new Date(), timezone, "yyyy-MM-dd");
}

function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: number })?.code === 11000;
}

function isActive(job: { status?: string | null }): boolean {
  return job.status === "queued" || job.status === "running";
}

async function setStage(workflowId: string, name: string, status: string, error?: string) {
  await WorkflowRun.updateOne(
    { _id: workflowId },
    {
      $set: { currentStage: name, status: status === "failed" ? "failed" : "running" },
      $push: { stages: { name, status, startedAt: new Date(), completedAt: new Date(), error } },
    },
  );
}

async function notifyDraft(clientId: string, draftId: string, approvers: string[]) {
  if (!(await hasLiveTelegramConfig()) && approvers.length === 0) return;
  const agencyIds = await getAuthorizedTelegramUserIds();
  const chatIds = [...new Set([...approvers, agencyIds[0]].filter(Boolean))];
  try {
    const draft = await ContentDraft.findOne({ clientId, _id: draftId, status: "pending_approval" });
    if (!draft) return;
    for (const chatId of chatIds) {
      await sendDraftForApproval(draftId, chatId);
      await recordLiveEvent({
        clientId,
        workflowRunId: draft.workflowRunId ? String(draft.workflowRunId) : undefined,
        from: "editorial-quality",
        to: "telegram",
        topic: draft.title ?? undefined,
        status: "completed",
        summary: `Sent to Telegram for approval: ${draft.title || "Post"}`,
      });
    }
  } catch (error) {
    logger.error({ err: error }, "The post was saved but could not be sent to Telegram");
  }
}

function postOn(clientId: string, date: string) {
  return ContentDraft.findOne({ clientId, dailyKey: dailyKeyFor(clientId, date) }).select("_id topicId status").lean();
}

function wasDeleted(clientId: string, date: string) {
  return ContentDraft.exists({ clientId, scheduledDate: date, deletedAt: { $ne: null } });
}

/** The first date from today with no post and no generation under way. */
export async function nextFreeDate(clientId: string, timezone: string, topicId?: string): Promise<string> {
  await connectDatabase();
  const start = today(timezone);
  const end = shiftDate(start, MAX_DAYS_AHEAD);
  const [posts, jobs] = await Promise.all([
    ContentDraft.find({ clientId, scheduledDate: { $gte: start, $lte: end } }).select("scheduledDate").lean(),
    ScheduledJob.find({ clientId, executionDate: { $gte: start, $lte: end }, jobKey: { $regex: `^daily-${clientId}-\\d{4}-\\d{2}-\\d{2}$` } })
      .select("executionDate status manualRetries metadata")
      .lean(),
  ]);
  const taken = new Set<string>(posts.map((post) => String(post.scheduledDate)));
  for (const job of jobs) {
    const failed = job.status === "failed" || job.status === "dead_letter";
    if (isActive(job)) taken.add(job.executionDate);
    // A failed date is offered again only to the topic that failed there.
    else if (failed && ((job.manualRetries ?? 0) >= MAX_MANUAL_RETRIES || (topicId && job.metadata?.topicId !== topicId))) {
      taken.add(job.executionDate);
    }
  }
  for (let offset = 0; offset <= MAX_DAYS_AHEAD; offset += 1) {
    const date = shiftDate(start, offset);
    if (!taken.has(date)) return date;
  }
  throw new UserError(`Every date in the next ${MAX_DAYS_AHEAD} days already has a post`, 409);
}

function checkManualDate(date: string, timezone: string) {
  if (!isCalendarDate(date)) throw new UserError("Choose a valid date");
  const start = today(timezone);
  if (date < start) throw new UserError("Choose today or a later date");
  if (date > shiftDate(start, MAX_DAYS_AHEAD)) throw new UserError(`Choose a date within the next ${MAX_DAYS_AHEAD} days`);
}

interface ClaimInput {
  clientId: string;
  date: string;
  timezone: string;
  jobType: "daily-content" | "manual-rerun" | "manual-topic";
  metadata: Record<string, unknown>;
}

async function insertJob(input: ClaimInput, extra: Record<string, unknown> = {}): Promise<Job | null> {
  try {
    return await ScheduledJob.create({
      clientId: input.clientId,
      jobKey: dailyJobKey(input.clientId, input.date),
      jobType: input.jobType,
      executionDate: input.date,
      timezone: input.timezone,
      status: "queued",
      metadata: input.metadata,
      ...extra,
    });
  } catch (error) {
    if (isDuplicateKey(error)) return null;
    throw error;
  }
}

/** One job per client and date. The unique job key and conditional updates settle races. */
async function claimJob(input: ClaimInput): Promise<EnqueueResult> {
  const { clientId, date, timezone } = input;
  const manual = input.jobType !== "daily-content";
  const base = { executionDate: date, timezone };
  const jobKey = dailyJobKey(clientId, date);

  for (let round = 0; round < 3; round += 1) {
    const existing: Job | null = await ScheduledJob.findOne({ jobKey });
    const post = await postOn(clientId, date);

    if (post) {
      if (manual) throw new DateTakenError(date);
      const job =
        existing ??
        (await insertJob(input, { status: "completed", completedAt: new Date(), draftId: post._id, topicIds: [post.topicId] }));
      if (!job) continue;
      return { ...base, duplicate: true, job, reason: "exists" };
    }

    if (!manual) {
      if (existing) {
        return { ...base, duplicate: true, job: existing, reason: isActive(existing) ? "in_progress" : "already_run" };
      }
      const deleted = await wasDeleted(clientId, date);
      const job = await insertJob(input, deleted ? { status: "completed", completedAt: new Date() } : {});
      if (!job) continue;
      return deleted ? { ...base, duplicate: true, job, reason: "deleted" } : { ...base, duplicate: false, job };
    }

    if (!existing) {
      const job = await insertJob(input);
      if (!job) continue;
      return { ...base, duplicate: false, job };
    }
    if (isActive(existing)) {
      if (input.metadata.topicId && existing.metadata?.topicId !== input.metadata.topicId) {
        throw new UserError(`Another post is already being generated for ${date}`, 409);
      }
      return { ...base, duplicate: true, job: existing, reason: "in_progress" };
    }

    const retry = existing.status === "failed" || existing.status === "dead_letter";
    const retries = existing.manualRetries ?? 0;
    if (retry && retries >= MAX_MANUAL_RETRIES) {
      throw new UserError(`Generation for ${date} has used all ${MAX_MANUAL_RETRIES} retries. Choose another date.`, 409);
    }
    const job = await ScheduledJob.findOneAndUpdate(
      { _id: existing._id, status: existing.status, manualRetries: retries ? retries : { $in: [0, null] } },
      {
        $set: { status: "queued", jobType: input.jobType, metadata: input.metadata, topicIds: [], timezone },
        ...(retry ? { $inc: { manualRetries: 1 } } : {}),
        $unset: { error: "", completedAt: "", startedAt: "", workflowRunId: "", draftId: "", leaseToken: "", leaseUntil: "" },
      },
      { returnDocument: "after" },
    );
    if (job) return { ...base, duplicate: false, job };
  }
  throw new UserError("Generation for that date is being started. Try again in a moment.", 409);
}

export async function enqueueDailyWorkflow(options: {
  clientId: string;
  triggeredBy: "schedule" | "manual";
  deferredDelivery?: boolean;
  executionDate?: string;
}): Promise<EnqueueResult> {
  await connectDatabase();
  await ensureDefaults();
  await assertDailyPostsMigrated();
  const profile = await loadClientProfile(options.clientId);
  if (!profile.active) throw new UserError("This client is paused");
  const manual = options.triggeredBy === "manual";
  if (manual && options.executionDate) checkManualDate(options.executionDate, profile.timezone);
  const date = options.executionDate || (manual ? await nextFreeDate(options.clientId, profile.timezone) : today(profile.timezone));
  return claimJob({
    clientId: options.clientId,
    date,
    timezone: profile.timezone,
    jobType: manual ? "manual-rerun" : "daily-content",
    metadata: options.deferredDelivery ? { deferredDelivery: true } : {},
  });
}

/** Lets an explicit retry from the automation panel restart an exhausted scheduled job. */
export async function retryScheduledJob(jobId: string): Promise<boolean> {
  const job = await ScheduledJob.findOneAndUpdate(
    {
      _id: jobId,
      status: { $in: ["failed", "dead_letter"] },
      manualRetries: { $not: { $gte: MAX_MANUAL_RETRIES } },
    },
    { $set: { status: "queued", retryCount: 0 }, $inc: { manualRetries: 1 }, $unset: { error: "", completedAt: "" } },
  );
  return Boolean(job);
}

async function findTopicJob(clientId: string, topicId: string) {
  return ScheduledJob.findOne({ clientId, jobType: TOPIC_JOB, "metadata.topicId": topicId }).sort({ updatedAt: -1 });
}

/** Queues one post for a topic a person chose. Pressing Generate twice returns the same job. */
export async function enqueueTopicWorkflow(options: {
  clientId: string;
  topicId: string;
  sourceUrl?: string;
  executionDate?: string;
}): Promise<EnqueueResult> {
  await connectDatabase();
  await ensureDefaults();
  await assertDailyPostsMigrated();
  if (!mongoose.isValidObjectId(options.topicId)) throw new UserError("Topic not found", 404);
  const profile = await loadClientProfile(options.clientId);
  if (!profile.active) throw new UserError("This client is paused");
  const topic = owned(await Topic.findOne({ _id: options.topicId, clientId: options.clientId }), "Topic not found");
  if (await ContentDraft.exists({ clientId: options.clientId, topicId: topic._id })) {
    throw new UserError("A post already exists for this topic", 409);
  }
  if (topic.status === "archived") throw new UserError("This topic is archived");

  const latest = await findTopicJob(options.clientId, options.topicId);
  if (latest && isActive(latest)) {
    return { duplicate: true, job: latest, executionDate: latest.executionDate, timezone: latest.timezone, reason: "in_progress" };
  }
  if (options.executionDate) checkManualDate(options.executionDate, profile.timezone);
  const date = options.executionDate || (await nextFreeDate(options.clientId, profile.timezone, options.topicId));
  if (await postOn(options.clientId, date)) throw new DateTakenError(date);

  const source = options.sourceUrl ? await attachSourceLink(options.sourceUrl) : null;
  const result = await claimJob({
    clientId: options.clientId,
    date,
    timezone: profile.timezone,
    jobType: TOPIC_JOB,
    metadata: { topicId: options.topicId },
  });
  if (!result.duplicate) {
    await Topic.updateOne(
      { _id: topic._id, clientId: options.clientId },
      {
        $set: { status: "selected", origin: "manual" },
        $unset: { skipReason: 1 },
        ...(source ? { $addToSet: { sourceIds: source._id, sourceUrls: source.url } } : {}),
      },
    );
  }
  return result;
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
    date: job.executionDate as string,
    error: job.error ?? undefined,
    /** The evidence was too weak, so another source link may fix it. */
    needsSource: job.status === "failed" && Boolean(job.metadata?.rejected),
    step: DESK_AGENTS.find((agent) => agent.key === agentRun?.agentName)?.label,
    workerOffline: job.status === "queued" && !heartbeat,
    draftIds: (job.metadata?.draftIds ?? []) as string[],
  };
}

export async function runDailyWorkflow(jobId: string) {
  await connectDatabase();
  const job = await ScheduledJob.findById(jobId).select("jobType").lean();
  const execute = () => executeDailyWorkflow(jobId);
  return withAutomation(execute, job?.jobType === "daily-content");
}

function describeError(error: unknown): string {
  if (!(error instanceof Error)) return "Post generation failed";
  if (error.name === "ZodError" || error instanceof SyntaxError) return "The model returned an unexpected format. Try again.";
  return error.message.slice(0, 1500);
}

async function executeDailyWorkflow(jobId: string) {
  await ensureDefaults();
  const pending = await ScheduledJob.findById(jobId).lean();
  if (!pending) throw new Error("Scheduled job not found");
  if (pending.status === "completed" || pending.status === "dead_letter") return null;
  const clientId = String(pending.clientId);
  const date: string = pending.executionDate;
  if (pending.jobKey !== dailyJobKey(clientId, date)) {
    await ScheduledJob.updateOne(
      { _id: jobId, status: { $in: ["queued", "running", "failed"] } },
      { $set: { status: "dead_letter", error: "This job predates the one-post-per-day limit", completedAt: new Date() } },
    );
    return null;
  }
  await assertDailyPostsMigrated();
  await waitForAutomation();

  const token = crypto.randomUUID();
  const now = new Date();
  const automated = pending.jobType === "daily-content";
  const job = await ScheduledJob.findOneAndUpdate(
    {
      _id: jobId,
      jobType: pending.jobType,
      $or: [
        { status: "queued" },
        { status: "running", $or: [{ leaseUntil: { $lte: now } }, { leaseUntil: null }] },
        ...(automated ? [{ status: "failed", retryCount: { $lt: MAX_AUTOMATIC_ATTEMPTS } }] : []),
      ],
    },
    { $set: { status: "running", leaseToken: token, leaseUntil: new Date(now.getTime() + LEASE_MS), startedAt: now } },
    { returnDocument: "after" },
  );
  if (!job) return null;

  const lease = { _id: job._id, leaseToken: token };
  const renew = setInterval(() => {
    void ScheduledJob.updateOne(lease, { $set: { leaseUntil: new Date(Date.now() + LEASE_MS) } }).catch((error) =>
      logger.warn({ err: error, jobId }, "Generation lease renewal failed"),
    );
  }, 30_000);
  renew.unref?.();
  const release = { leaseToken: "", leaseUntil: "" };
  const finish = (set: Record<string, unknown>, unset: Record<string, string> = {}) =>
    ScheduledJob.updateOne(lease, { $set: { ...set, completedAt: new Date() }, $unset: { ...release, ...unset } });

  const chosenTopicId = job.jobType === TOPIC_JOB ? String(job.metadata?.topicId ?? "") : "";
  const metadata = (job.metadata ?? {}) as Record<string, unknown>;
  let workflowId = "";

  try {
    await WorkflowRun.updateMany(
      { clientId, correlationId: job.jobKey, status: "running" },
      { $set: { status: "failed", error: "Interrupted; recovered by a later attempt", completedAt: new Date() } },
    );

    const existing = await postOn(clientId, date);
    if (existing) {
      await finish(
        { status: "completed", draftId: existing._id, topicIds: [existing.topicId], metadata: { ...metadata, draftIds: [String(existing._id)] } },
        { error: "" },
      );
      return null;
    }
    if (automated && (await wasDeleted(clientId, date))) {
      await finish({ status: "completed" }, { error: "" });
      return null;
    }

    const profile = await loadClientProfile(clientId);
    const workflow = await WorkflowRun.create({
      clientId,
      executionId: crypto.randomUUID(),
      type: job.jobType,
      status: "running",
      timezone: job.timezone,
      startedAt: new Date(),
      triggeredBy: automated ? "schedule" : "manual",
      correlationId: job.jobKey,
    });
    workflowId = String(workflow._id);
    await ScheduledJob.updateOne(lease, { $set: { workflowRunId: workflow._id } });
    const origin = automated ? "scheduler" : "editor";
    const stillHeld = async () => {
      if (!(await ScheduledJob.exists({ ...lease, status: "running" }))) {
        throw new Error("Another worker took over generation for this date");
      }
    };

    await withTrace(
      {
        workflowRunId: workflowId,
        workflowType: workflow.type,
        current: { from: origin, summary: chosenTopicId ? "Editor selected a topic" : "Start daily content workflow" },
      },
      async () => {
        let saved: { draftId: string; topicId: unknown } | null = null;

        if (chosenTopicId) {
          const topic = owned(await Topic.findOne({ _id: chosenTopicId, clientId }), "Topic not found");
          const trace = traceStorage.getStore();
          if (trace) trace.topic = topic.title;
          await setStage(workflowId, `generate:${topic.title}`, "running");
          const { draft } = await generateDraftForTopic(clientId, chosenTopicId, workflowId, { scheduledDate: date, beforeSave: stillHeld });
          saved = { draftId: String(draft._id), topicId: topic._id };
        } else {
          await setStage(workflowId, "research-ingestion", "running");
          await recordLiveEvent({
            clientId, workflowRunId: workflowId, from: origin,
            to: "ingestion", status: "running", summary: "Collecting research for today's post",
          });
          await ensureDailyIngestion(workflowId).catch(() => undefined);
          await recordLiveEvent({
            clientId, workflowRunId: workflowId, from: "scheduler",
            to: "ingestion", status: "completed", summary: "Research collection finished",
          });
          const trace = traceStorage.getStore();
          if (trace) trace.current = { from: "ingestion", summary: "Recent research is available for topic selection" };
          await setStage(workflowId, "assignment", "running");

          const rejections: string[] = [];
          const tried: string[] = [];
          for (let attempt = 0; attempt < MAX_TOPICS_PER_ATTEMPT && !saved; attempt += 1) {
            await waitForAutomation();
            const assignment = await selectDeskAssignment(clientId, profile, workflowId, tried);
            if (!assignment) {
              rejections.push("The assignment editor did not find a fresh subject with enough evidence");
              continue;
            }
            tried.push(assignment.title);
            await setStage(workflowId, `generate:${assignment.title}`, "running");
            try {
              const { draft } = await generateDraftForTopic(clientId, String(assignment._id), workflowId, {
                scheduledDate: date,
                beforeSave: stillHeld,
              });
              saved = { draftId: String(draft._id), topicId: assignment._id };
            } catch (error) {
              if (!(error instanceof TopicRejectedError) && !(error instanceof GenerationRejectedError)) {
                await Topic.updateOne({ _id: assignment._id, clientId }, { $set: { status: "discovered" } });
                throw error;
              }
              logger.warn({ jobId, clientId, date, topic: assignment.title, reason: error.message }, "Generated post discarded");
              rejections.push(`${assignment.title}: ${error.message}`);
              await setStage(workflowId, `skipped:${assignment.title}`, "skipped", error.message);
            }
          }
          if (!saved) throw new Error(`No post passed review, so nothing was saved. ${rejections.join(" | ")}`.trim());
        }

        await WorkflowRun.updateOne(
          { _id: workflowId },
          { $set: { status: "completed", currentStage: "completed", completedAt: new Date(), topicIds: [saved.topicId], draftIds: [saved.draftId] } },
        );
        await finish(
          { status: "completed", draftId: saved.draftId, topicIds: [saved.topicId], metadata: { ...metadata, draftIds: [saved.draftId] } },
          { error: "" },
        );
        if (!metadata.deferredDelivery) await notifyDraft(clientId, saved.draftId, profile.approvers);
      },
    );
    return WorkflowRun.findById(workflowId);
  } catch (error) {
    const interrupted = error instanceof AutomationInterruptedError;
    const rejected = error instanceof TopicRejectedError;
    const message = describeError(error);
    logger.error({ err: error, jobId, clientId, date }, "Post generation failed; no post was saved");
    if (workflowId) {
      await WorkflowRun.updateOne(
        { _id: workflowId },
        {
          $set: {
            status: "failed",
            error: message,
            completedAt: new Date(),
            ...(chosenTopicId && mongoose.isValidObjectId(chosenTopicId) ? { topicIds: [chosenTopicId] } : {}),
          },
        },
      );
    }
    if (chosenTopicId && mongoose.isValidObjectId(chosenTopicId)) {
      await Topic.updateOne(
        { _id: chosenTopicId, clientId, status: "selected" },
        { $set: { status: "skipped", skipReason: message } },
      );
    }

    if (interrupted) {
      await ScheduledJob.updateOne(lease, { $set: { status: "queued", error: message }, $unset: release });
      throw error;
    }
    const attempts = (job.retryCount ?? 0) + 1;
    await finish({
      status: automated && attempts >= MAX_AUTOMATIC_ATTEMPTS ? "dead_letter" : "failed",
      error: message,
      ...(automated ? { retryCount: attempts } : {}),
      metadata: { ...metadata, rejected },
    });

    if (!chosenTopicId) {
      const client = await Client.findById(clientId).lean();
      const chatId = client?.approvers?.[0] || (await getAuthorizedTelegramUserIds())[0];
      if (chatId && (await hasLiveTelegramConfig())) {
        await notifyAdministrator(chatId, `${client?.name ?? "Daily"} post generation for ${date} failed: ${message.slice(0, 600)}`).catch(
          (notifyError) => logger.error({ err: notifyError }, "Failed to send Telegram failure notice"),
        );
      }
    }
    if (chosenTopicId && !isControlError(error) && (rejected || error instanceof GenerationRejectedError)) {
      return workflowId ? WorkflowRun.findById(workflowId) : null;
    }
    throw error;
  } finally {
    clearInterval(renew);
    if (workflowId) await recordWorkflowCost(workflowId).catch(() => 0);
  }
}
