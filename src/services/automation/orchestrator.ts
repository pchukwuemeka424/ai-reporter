import { connectDatabase } from "@/lib/database/connection";
import { logger } from "@/lib/logging/logger";
import { getAutomationQueue } from "@/lib/queue/queues";
import { SCHEDULE_KEYS, type ScheduleKey } from "@/lib/automation/config";
import { isDue, latestOccurrence, localDate } from "@/lib/automation/time";
import { withAutomation } from "@/lib/live/context";
import { recordLiveEvent, redact } from "@/lib/live/events";
import { AutomationJob, Newsletter } from "@/models/Automation";
import { Client } from "@/models/Client";
import { ScheduledJob } from "@/models/ScheduledJob";
import { WorkflowRun } from "@/models/WorkflowRun";
import { ensureDailyIngestion } from "@/services/research/ingestion.service";
import { enqueueDailyWorkflow, retryScheduledJob, runDailyWorkflow } from "@/workflows/daily-content/run";
import {
  AutomationBudgetError,
  AutomationInterruptedError,
  assertBudget,
  getAutomationSettings,
  isAutomationEnabled,
  waitForAutomation,
} from "@/services/automation/control";
import { automationRecipient, deliver, postForDate } from "@/services/automation/delivery.service";
import { formatNewsletter, prepareNewsletter } from "@/services/automation/newsletter.service";
import { UserError } from "@/lib/errors";
import { isCostLimitError } from "@/lib/llm/budget-error";

const MAX_ATTEMPTS = 3;
const LEASE_MS = 90_000;

class Waiting extends Error {}

function isDuplicate(error: unknown) {
  return (error as { code?: number })?.code === 11000;
}

export async function initializeAutomation(now = new Date()) {
  const settings = await getAutomationSettings();
  if (settings.activatedAt) return settings;
  const { SystemSettings } = await import("@/models/SystemSettings");
  await connectDatabase();
  await SystemSettings.updateOne(
    { key: "default", "automation.activatedAt": { $exists: false } },
    { $set: { "automation.activatedAt": now.toISOString() } },
    { upsert: true },
  );
  return getAutomationSettings();
}

async function createJob(input: {
  kind: ScheduleKey;
  clientId?: string;
  date: string;
  scheduledFor: Date;
  manual?: boolean;
  key?: string;
}) {
  const key =
    input.key ??
    (input.kind === "research"
      ? `research:${input.scheduledFor.toISOString()}`
      : `${input.kind}:${input.clientId}:${input.date}`);
  try {
    return await AutomationJob.findOneAndUpdate(
      { key },
      {
        $setOnInsert: {
          key,
          kind: input.kind,
          clientId: input.clientId,
          date: input.date,
          scheduledFor: input.scheduledFor,
          manual: Boolean(input.manual),
          status: "queued",
          attempts: 0,
        },
      },
      { upsert: true, returnDocument: "after" },
    );
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    const existing = await AutomationJob.findOne({ key });
    if (!existing) throw error;
    return existing;
  }
}

async function enqueue(id: string) {
  const queue = getAutomationQueue();
  const bullId = `automation-${id}`;
  const existing = await queue.getJob(bullId);
  if (existing) {
    const state = await existing.getState();
    if (["completed", "failed", "unknown"].includes(state)) {
      await existing.remove().catch(() => undefined);
    } else if (state === "active") {
      // A crashed worker can leave its queue entry active. Dispatch a recovery
      // entry; the MongoDB lease ensures that only one worker executes the job.
      const recoveryId = `${bullId}-recovery`;
      const recovery = await queue.getJob(recoveryId);
      if (recovery) {
        const recoveryState = await recovery.getState();
        if (["completed", "failed", "unknown"].includes(recoveryState)) {
          await recovery.remove().catch(() => undefined);
        } else if (recoveryState !== "active") {
          return;
        } else {
          await queue.add(
            "automation-job",
            { automationJobId: id },
            { jobId: `${recoveryId}-${Math.floor(Date.now() / 30_000)}` },
          );
          return;
        }
      }
      await queue.add("automation-job", { automationJobId: id }, { jobId: recoveryId });
      return;
    } else {
      return;
    }
  }
  await queue.add("automation-job", { automationJobId: id }, { jobId: bullId });
}

/** Creates due jobs and dispatches pending ones. Safe to call repeatedly. */
export async function automationTick(now = new Date()): Promise<void> {
  await connectDatabase();
  const settings = await initializeAutomation(now);
  if (!settings.enabled) return;

  const date = localDate(now, settings.timezone);
  const clients = await Client.find({ active: true }).select("_id").lean();

  for (const kind of SCHEDULE_KEYS) {
    const schedule = settings.schedules[kind];
    if (!schedule.enabled) continue;
    const occurrence = latestOccurrence(kind, schedule.time, settings.timezone, now);
    if (!occurrence || !isDue(occurrence, settings.activatedAt)) continue;
    if (schedule.since && occurrence.getTime() < new Date(schedule.since).getTime()) continue;

    if (kind === "research") {
      await createJob({ kind, date, scheduledFor: occurrence });
    } else {
      for (const client of clients) {
        await createJob({ kind, clientId: String(client._id), date, scheduledFor: occurrence });
      }
    }
  }

  // Expire unfinished work from previous days so an old outage does not send stale content.
  await AutomationJob.updateMany(
    {
      date: { $lt: date },
      status: { $in: ["queued", "waiting"] },
    },
    { $set: { status: "skipped", result: "Expired at the end of the day", completedAt: now } },
  );
  await AutomationJob.updateMany(
    { status: "running", leaseUntil: { $lte: now } },
    { $set: { status: "queued", error: "Recovered after an interrupted worker" }, $unset: { leaseUntil: "", leaseToken: "" } },
  );

  const pending = await AutomationJob.find({
    status: { $in: ["queued", "waiting"] },
    $or: [{ nextAttemptAt: { $exists: false } }, { nextAttemptAt: null }, { nextAttemptAt: { $lte: now } }],
  })
    .sort({ scheduledFor: 1 })
    .limit(100)
    .lean();

  for (const job of pending) {
    const kind = job.kind as ScheduleKey;
    if (!job.manual && !settings.schedules[kind].enabled) {
      await AutomationJob.updateOne(
        { _id: job._id, status: { $in: ["queued", "waiting"] } },
        { $set: { status: "skipped", result: "Schedule disabled", completedAt: now } },
      );
      continue;
    }
    await enqueue(String(job._id));
  }
}

export async function runAutomationNow(kind: ScheduleKey, clientId: string) {
  await connectDatabase();
  const settings = await initializeAutomation();
  if (!settings.enabled) throw new UserError("Start automation before running a scheduled task", 409);
  const client = await Client.findById(clientId).lean();
  if (!client?.active) throw new UserError("This client is paused", 409);
  const now = new Date();
  const date = localDate(now, settings.timezone);
  const key = kind === "research" ? `research:manual:${now.getTime()}` : `${kind}:${clientId}:${date}`;
  const job = await createJob({
    kind,
    clientId: kind === "research" ? undefined : clientId,
    date,
    scheduledFor: now,
    manual: true,
    key,
  });

  if (["failed", "skipped"].includes(job.status)) {
    await AutomationJob.updateOne(
      { _id: job._id },
      { $set: { status: "queued", attempts: 0, manual: true }, $unset: { error: "", nextAttemptAt: "", completedAt: "" } },
    );
  } else if (["queued", "waiting"].includes(job.status)) {
    await AutomationJob.updateOne(
      { _id: job._id },
      { $set: { manual: true }, $unset: { nextAttemptAt: "" } },
    );
  } else if (job.status === "completed") {
    return { id: String(job._id), status: "completed", message: "This task already completed today" };
  }
  await enqueue(String(job._id));
  return { id: String(job._id), status: "queued", message: "Task queued" };
}

type JobDoc = InstanceType<typeof AutomationJob>;

async function dependency(job: JobDoc, kind: "generatePosts" | "generateNewsletter") {
  const clientId = String(job.clientId);
  let source = await AutomationJob.findOne({ key: `${kind}:${clientId}:${job.date}` });
  if (!source) {
    const settings = await getAutomationSettings();
    if (!settings.schedules[kind].enabled && !job.manual) {
      throw new Error(`The preparation task for ${kind === "generatePosts" ? "posts" : "the newsletter"} is disabled`);
    }
    source = await createJob({
      kind,
      clientId,
      date: job.date,
      scheduledFor: new Date(),
      manual: Boolean(job.manual),
    });
    await enqueue(String(source._id));
  }
  if (["queued", "running", "waiting"].includes(source.status)) throw new Waiting();
  return source;
}

async function execute(job: JobDoc): Promise<string> {
  const kind = job.kind as ScheduleKey;
  const clientId = job.clientId ? String(job.clientId) : "";

  if (kind === "research") {
    await recordLiveEvent({ from: "scheduler", to: "ingestion", workflowType: "research-ingestion", status: "running", summary: "Refreshing research feeds" });
    try {
      await ensureDailyIngestion(undefined, { force: true });
      await recordLiveEvent({ from: "scheduler", to: "ingestion", workflowType: "research-ingestion", status: "completed", summary: "Research feeds refreshed" });
      return "Research feeds refreshed";
    } catch (error) {
      await recordLiveEvent({
        from: "scheduler", to: "ingestion", workflowType: "research-ingestion", status: "failed",
        summary: "Research refresh failed", error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  const client = await Client.findById(clientId).lean();
  if (!client?.active) throw new UserError("This client is paused");

  if (kind === "generatePosts") {
    if (await postForDate(clientId, job.date)) return "A post for this date already exists";
    let scheduled = job.scheduledJobId ? await ScheduledJob.findById(job.scheduledJobId) : null;
    if (!scheduled) {
      const queued = await enqueueDailyWorkflow({
        clientId,
        triggeredBy: "schedule",
        deferredDelivery: true,
        executionDate: job.date,
      });
      scheduled = await ScheduledJob.findById(queued.job._id);
      if (!scheduled) throw new Error("Daily content job could not be created");
      await AutomationJob.updateOne({ _id: job._id }, { $set: { scheduledJobId: String(scheduled._id) } });
      if (queued.reason === "exists") return "A post for this date already exists";
    }
    if (scheduled.status === "completed") return "Generation for this date already ran";
    if (scheduled.jobType !== "daily-content") {
      if (["queued", "running"].includes(scheduled.status)) throw new Waiting();
      throw new UserError(scheduled.error || "Manual generation for this date failed");
    }
    if (scheduled.status === "dead_letter") {
      // An explicit manual retry can restart a dead-lettered daily job, within the retry limit.
      if (!job.manual || !(await retryScheduledJob(String(scheduled._id)))) {
        throw new AutomationBudgetError(scheduled.error || "Daily post generation exhausted its retries");
      }
    }
    await assertBudget();
    try {
      await runDailyWorkflow(String(scheduled._id));
    } finally {
      const current = await ScheduledJob.findById(scheduled._id).select("workflowRunId").lean();
      if (current?.workflowRunId) {
        await AutomationJob.updateOne({ _id: job._id }, { $set: { workflowRunId: String(current.workflowRunId) } });
      }
    }
    const finished = await ScheduledJob.findById(scheduled._id).lean();
    if (finished?.status === "running") throw new Waiting();
    if (finished?.status !== "completed") {
      throw new Error(finished?.error || "Daily post generation did not complete");
    }
    return (await postForDate(clientId, job.date)) ? "Today's post is ready for review" : "No post was needed for this date";
  }

  if (kind === "generateNewsletter") {
    const newsletter = await prepareNewsletter(clientId, job.date);
    if (!newsletter) return "No new research stories available";
    await AutomationJob.updateOne({ _id: job._id }, { $set: { workflowRunId: newsletter.workflowRunId } });
    return `Newsletter prepared with ${newsletter.stories.length} stories`;
  }

  if (kind === "sendPosts") {
    const prepared = await postForDate(clientId, job.date);
    const source = prepared
      ? ((await AutomationJob.findOne({ key: `generatePosts:${clientId}:${job.date}` })) ?? { status: "completed", error: "", workflowRunId: undefined })
      : await dependency(job, "generatePosts");
    const post = prepared ?? (await postForDate(clientId, job.date));
    if (post && post.status !== "pending_approval") return "Today's post has already been reviewed";
    const recipient = await automationRecipient(clientId);
    const drafts = post ? [post] : [];
    const { AutomationDelivery } = await import("@/models/Automation");
    let sent = 0;
    let already = 0;
    const errors: string[] = [];

    for (const draft of drafts) {
      const delivered = await AutomationDelivery.exists({
        clientId,
        date: job.date,
        kind: "post",
        contentId: String(draft._id),
        status: "sent",
      });
      if (delivered) {
        already += 1;
        continue;
      }
      if ((draft.telegramMessages ?? []).some((message: { chatId: string }) => message.chatId === recipient)) {
        already += 1;
        continue;
      }
      try {
        const result = await deliver({
          clientId,
          date: job.date,
          kind: "post",
          contentId: String(draft._id),
          recipient,
          title: draft.title || "Daily post",
          workflowRunId: draft.workflowRunId ? String(draft.workflowRunId) : source.workflowRunId ?? undefined,
        });
        if (result) sent += 1;
      } catch (error) {
        if (error instanceof AutomationInterruptedError) throw error;
        errors.push(error instanceof Error ? error.message : String(error));
      }
    }
    if (errors.length) throw new Error(errors.join(" | "));
    if (sent + already === 0) {
      await deliver({
        clientId,
        date: job.date,
        kind: "notice",
        contentId: "posts",
        recipient,
        title: "No daily post available",
        text:
          source.status === "failed"
            ? `AI Risk Desk: today's post for ${client.name} could not be generated. ${redact(source.error || "", 500)}`
            : `AI Risk Desk: there is no post for ${client.name} today. You can generate one from the calendar.`,
        workflowRunId: source.workflowRunId ?? undefined,
      });
      return "Sent a notice that no post was ready";
    }
    return sent ? "Sent today's post to Telegram" : "Today's post was already delivered";
  }

  if (kind === "sendNewsletter") {
    const source = await dependency(job, "generateNewsletter");
    const recipient = await automationRecipient(clientId);
    const newsletter = await Newsletter.findOne({ key: `newsletter:${clientId}:${job.date}` });
    if (!newsletter) {
      if (source.status === "failed") throw new Error(source.error || "Newsletter generation failed");
      return "No new research stories available";
    }
    if (newsletter.sentAt) return "Newsletter already delivered";
    await deliver({
      clientId,
      date: job.date,
      kind: "newsletter",
      contentId: String(newsletter._id),
      recipient,
      title: newsletter.title,
      text: formatNewsletter(newsletter),
      workflowRunId: newsletter.workflowRunId ?? undefined,
    });
    return "Newsletter sent to Telegram";
  }

  throw new Error(`Unknown automation task: ${kind}`);
}

export async function processAutomationJob(id: string): Promise<void> {
  await connectDatabase();
  if (!(await isAutomationEnabled())) return;
  const token = crypto.randomUUID();
  const now = new Date();
  const job = await AutomationJob.findOneAndUpdate(
    {
      _id: id,
      $or: [
        { status: { $in: ["queued", "waiting"] } },
        { status: "running", leaseUntil: { $lte: now } },
      ],
    },
    {
      $set: { status: "running", startedAt: now, leaseToken: token, leaseUntil: new Date(now.getTime() + LEASE_MS) },
      $inc: { attempts: 1 },
      $unset: { nextAttemptAt: "" },
    },
    { returnDocument: "after" },
  );
  if (!job) return;

  const renew = setInterval(() => {
    void AutomationJob.updateOne(
      { _id: job._id, leaseToken: token },
      { $set: { leaseUntil: new Date(Date.now() + LEASE_MS) } },
    ).catch((error) => logger.warn({ err: error }, "Automation job lease renewal failed"));
  }, 30_000);
  renew.unref?.();

  const owned = { _id: job._id, leaseToken: token };
  try {
    const result = await withAutomation(async () => {
      await waitForAutomation();
      return execute(job);
    });
    await AutomationJob.updateOne(owned, {
      $set: { status: "completed", result, completedAt: new Date() },
      $unset: { error: "", leaseUntil: "", leaseToken: "" },
    });
  } catch (error) {
    if (error instanceof Waiting) {
      await AutomationJob.updateOne(owned, {
        $set: { status: "waiting", nextAttemptAt: new Date(Date.now() + 15_000), result: "Waiting for content preparation" },
        $inc: { attempts: -1 },
        $unset: { leaseUntil: "", leaseToken: "" },
      });
      return;
    }
    const message = redact(error instanceof Error ? error.message : String(error));
    if (error instanceof AutomationInterruptedError) {
      await AutomationJob.updateOne(owned, {
        $set: { status: "queued", error: message },
        $inc: { attempts: -1 },
        $unset: { leaseUntil: "", leaseToken: "" },
      });
      return;
    }
    const final =
      job.attempts >= MAX_ATTEMPTS ||
      error instanceof AutomationBudgetError ||
      error instanceof UserError ||
      isCostLimitError(error);
    await AutomationJob.updateOne(owned, {
      $set: {
        status: final ? "failed" : "queued",
        error: message,
        ...(final
          ? { completedAt: new Date() }
          : { nextAttemptAt: new Date(Date.now() + 60_000 * 2 ** Math.max(0, job.attempts - 1)) }),
      },
      $unset: { leaseUntil: "", leaseToken: "" },
    });
    logger.error({ err: error, automationJobId: id, kind: job.kind }, "Automation job failed");
  } finally {
    clearInterval(renew);
  }
}

export async function recoverInterruptedWorkflows(): Promise<void> {
  // Workflow records are marked by the worker that takes over their job.
  await WorkflowRun.updateMany(
    {
      status: "running",
      type: "newsletter",
      startedAt: { $lt: new Date(Date.now() - 30 * 60_000) },
    },
    { $set: { status: "failed", error: "Newsletter workflow was interrupted", completedAt: new Date() } },
  );
}

