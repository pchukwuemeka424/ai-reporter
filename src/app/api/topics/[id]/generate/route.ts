import { z } from "zod";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { dispatchDailyJob } from "@/lib/queue/queues";
import { sourceUrlSchema } from "@/services/topics/ideas.service";
import { enqueueTopicWorkflow, topicJobStatus } from "@/workflows/daily-content/run";

type Context = { params: Promise<{ id: string }> };

const bodySchema = z.object({ sourceUrl: z.union([z.literal(""), sourceUrlSchema]).optional(), date: z.string().trim().max(10).optional() });

/** Progress of the latest run for one topic. */
export async function GET(request: Request, context: Context) {
  return withClient(
    request,
    async (client) => {
      const { id } = await context.params;
      return jsonOk(await topicJobStatus(String(client._id), id));
    },
    { limit: 120 },
  );
}

export async function POST(request: Request, context: Context) {
  return withClient(
    request,
    async (client) => {
      const { id } = await context.params;
      const { sourceUrl, date } = bodySchema.parse(await request.json().catch(() => ({})));
      const queued = await enqueueTopicWorkflow({ clientId: String(client._id), topicId: id, sourceUrl, executionDate: date || undefined });
      const jobId = String(queued.job._id);
      if (queued.job.status === "queued") await dispatchDailyJob(jobId, "manual-topic");
      return jsonOk({ jobId, duplicate: queued.duplicate, status: queued.job.status, date: queued.executionDate }, 202);
    },
    { mutate: true, limit: 10 },
  );
}
