import { z } from "zod";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { ScheduledJob } from "@/models/ScheduledJob";
import { WorkflowRun } from "@/models/WorkflowRun";
import { enqueueDailyWorkflow, nextFreeDate } from "@/workflows/daily-content/run";
import { dispatchDailyJob } from "@/lib/queue/queues";

const bodySchema = z.object({ date: z.string().trim().max(10).optional() });

export async function GET(request: Request) {
  return withClient(request, async (client) => {
    const clientId = String(client._id);
    const [jobs, workflows, freeDate] = await Promise.all([
      ScheduledJob.find({ clientId }).sort({ updatedAt: -1 }).limit(50).select("-leaseToken").lean(),
      WorkflowRun.find({ clientId }).sort({ createdAt: -1 }).limit(20).lean(),
      nextFreeDate(clientId, client.timezone || "Europe/London").catch(() => null),
    ]);
    return jsonOk({ jobs, workflows, nextFreeDate: freeDate });
  });
}

export async function POST(request: Request) {
  return withClient(
    request,
    async (client) => {
      const { date } = bodySchema.parse(await request.json().catch(() => ({})));
      const queued = await enqueueDailyWorkflow({
        clientId: String(client._id),
        triggeredBy: "manual",
        executionDate: date || undefined,
      });
      const jobId = String(queued.job._id);
      if (queued.job.status === "queued") await dispatchDailyJob(jobId, "daily-content");
      return jsonOk({ jobId, duplicate: queued.duplicate, status: queued.job.status, date: queued.executionDate });
    },
    { mutate: true, limit: 10 },
  );
}
