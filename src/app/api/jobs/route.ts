import { withAuth } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { connectDatabase } from "@/lib/database/connection";
import { ScheduledJob } from "@/models/ScheduledJob";
import { WorkflowRun } from "@/models/WorkflowRun";
import { enqueueDailyWorkflow } from "@/workflows/daily-content/run";
import { getDailyQueue } from "@/lib/queue/queues";

export async function GET(request: Request) {
  return withAuth(request, async () => {
    await connectDatabase();
    const [jobs, workflows] = await Promise.all([
      ScheduledJob.find().sort({ createdAt: -1 }).limit(50).lean(),
      WorkflowRun.find().sort({ createdAt: -1 }).limit(20).lean(),
    ]);
    return jsonOk({ jobs, workflows });
  });
}

export async function POST(request: Request) {
  return withAuth(
    request,
    async () => {
      const queued = await enqueueDailyWorkflow({ triggeredBy: "manual", force: true });
      await getDailyQueue().add(
        "daily-content",
        { jobId: String(queued.job._id) },
        { jobId: queued.job.jobKey },
      );
      return jsonOk({ jobId: String(queued.job._id) });
    },
    { mutate: true, limit: 10 },
  );
}
