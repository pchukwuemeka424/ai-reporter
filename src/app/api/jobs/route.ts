import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { ScheduledJob } from "@/models/ScheduledJob";
import { WorkflowRun } from "@/models/WorkflowRun";
import { enqueueDailyWorkflow } from "@/workflows/daily-content/run";
import { getDailyQueue } from "@/lib/queue/queues";

export async function GET(request: Request) {
  return withClient(request, async (_user, client) => {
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
    async (_user, client) => {
      const queued = await enqueueDailyWorkflow({ clientId: String(client._id), triggeredBy: "manual", force: true });
      await getDailyQueue().add("daily-content", { jobId: String(queued.job._id) }, { jobId: String(queued.job._id) });
      return jsonOk({ jobId: String(queued.job._id) });
    },
    { mutate: true, limit: 10 },
  );
}
