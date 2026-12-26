import { getEnv } from "@/config/env";
import { jsonError, jsonOk, handleRouteError } from "@/lib/api/http";
import { enqueueDailyWorkflow } from "@/workflows/daily-content/run";
import { getDailyQueue } from "@/lib/queue/queues";
import { writeAuditLog } from "@/services/audit/audit.service";

export async function POST(request: Request) {
  try {
    const secret = request.headers.get("x-cron-secret") || request.headers.get("authorization")?.replace("Bearer ", "");
    if (!secret || secret !== getEnv().CRON_SECRET) {
      return jsonError("Unauthorised cron request", 401);
    }
    const queued = await enqueueDailyWorkflow({ triggeredBy: "cron" });
    if (queued.duplicate) {
      return jsonOk({ duplicate: true, jobId: String(queued.job._id) });
    }
    await getDailyQueue().add(
      "daily-content",
      { jobId: String(queued.job._id) },
      { jobId: queued.job.jobKey },
    );
    await writeAuditLog({
      actorType: "cron",
      action: "enqueue_daily",
      resourceType: "scheduled_job",
      resourceId: String(queued.job._id),
    });
    return jsonOk({ duplicate: false, jobId: String(queued.job._id) });
  } catch (error) {
    return handleRouteError(error);
  }
}
