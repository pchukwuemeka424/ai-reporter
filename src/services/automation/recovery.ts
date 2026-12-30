import { connectDatabase } from "@/lib/database/connection";
import { getDailyQueue } from "@/lib/queue/queues";
import { ScheduledJob } from "@/models/ScheduledJob";
import { AutomationJob } from "@/models/Automation";
import { logger } from "@/lib/logging/logger";

/** Requeues manual workflow jobs whose queue entry was lost. Automated jobs are recovered by the orchestrator. */
export async function recoverManualJobs(now = new Date()): Promise<number> {
  await connectDatabase();
  const jobs = await ScheduledJob.find({
    status: { $in: ["queued", "running"] },
    jobType: { $in: ["manual-rerun", "manual-topic"] },
    updatedAt: { $gte: new Date(now.getTime() - 24 * 60 * 60_000), $lte: new Date(now.getTime() - 2 * 60_000) },
  }).limit(50);
  const queue = getDailyQueue();
  let recovered = 0;
  for (const job of jobs) {
    const id = String(job._id);
    const existing = await queue.getJob(id);
    if (existing) {
      const state = await existing.getState();
      if (!["failed", "completed", "unknown"].includes(state)) continue;
      await existing.remove();
    }
    if (job.status === "running" && job.leaseUntil && job.leaseUntil > now) continue;
    const recoveries = Number(job.metadata?.recoveries ?? 0);
    if (recoveries >= 3) {
      job.status = "failed";
      job.error = "The workflow was interrupted repeatedly";
      job.completedAt = now;
      job.leaseToken = undefined;
      job.leaseUntil = undefined;
      await job.save();
      continue;
    }
    job.set("metadata", { ...(job.metadata ?? {}), recoveries: recoveries + 1 });
    await job.save();
    await queue.add(job.jobType, { jobId: id }, { jobId: id, attempts: 1 });
    recovered += 1;
    logger.info({ jobId: id }, "Recovered interrupted workflow job");
  }

  const { recoverStaleRevisions } = await import("@/services/approvals/approval.service");
  await recoverStaleRevisions(now);

  // Release automation leases left behind by a crashed worker.
  await AutomationJob.updateMany(
    { status: "running", leaseUntil: { $lte: now } },
    { $set: { status: "queued" }, $unset: { leaseUntil: "", leaseToken: "" } },
  );
  return recovered;
}
