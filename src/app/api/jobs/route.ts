import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { ScheduledJob } from "@/models/ScheduledJob";
import { WorkflowRun } from "@/models/WorkflowRun";
import { enqueueDailyWorkflow } from "@/workflows/daily-content/run";
import { getDailyQueue } from "@/lib/queue/queues";

export async function GET(request: Request) {
  return withClient(request, async (client) => {
    const clientId = String(client._id);
    const [jobs, workflows] = await Promise.all([
      ScheduledJob.find({ clientId }).sort({ createdAt: -1 }).limit(50).lean(),
      WorkflowRun.find({ clientId }).sort({ createdAt: -1 }).limit(20).lean(),
    ]);
    return jsonOk({ jobs, workflows });
  });
}

export async function POST(request: Request) {
  return withClient(
    request,
    async (client) => {
      const queued = await enqueueDailyWorkflow({ clientId: String(client._id), triggeredBy: "manual", force: true });
      const queue = getDailyQueue();
      const jobId = String(queued.job._id);
      const existing = await queue.getJob(jobId);
      const state = existing ? await existing.getState() : null;
      if (!existing || state === "failed" || state === "completed") {
        if (existing) await existing.remove();
        await queue.add("daily-content", { jobId }, { jobId });
      }
      return jsonOk({ jobId, duplicate: queued.duplicate, status: queued.job.status });
    },
    { mutate: true, limit: 10 },
  );
}
