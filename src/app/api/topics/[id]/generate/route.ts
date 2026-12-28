import { z } from "zod";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { getDailyQueue } from "@/lib/queue/queues";
import { sourceUrlSchema } from "@/services/topics/ideas.service";
import { enqueueTopicWorkflow, topicJobStatus } from "@/workflows/daily-content/run";

type Context = { params: Promise<{ id: string }> };

const bodySchema = z.object({ sourceUrl: z.union([z.literal(""), sourceUrlSchema]).optional() });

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
      const { sourceUrl } = bodySchema.parse(await request.json());
      const queued = await enqueueTopicWorkflow({ clientId: String(client._id), topicId: id, sourceUrl });
      const queue = getDailyQueue();
      const jobId = String(queued.job._id);
      const existing = await queue.getJob(jobId);
      const state = existing ? await existing.getState() : null;
      if (!existing || state === "failed" || state === "completed") {
        if (existing) await existing.remove();
        // Model calls already retry. A second full run would only repeat the cost.
        await queue.add("manual-topic", { jobId }, { jobId, attempts: 1 });
      }
      return jsonOk({ jobId, duplicate: queued.duplicate, status: queued.job.status }, 202);
    },
    { mutate: true, limit: 10 },
  );
}
