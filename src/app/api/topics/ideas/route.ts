import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { createTopicIdeas, ideasInputSchema, latestTopicIdeas } from "@/services/topics/ideas.service";

export async function GET(request: Request) {
  return withClient(request, async (client) => jsonOk({ items: await latestTopicIdeas(String(client._id)) }));
}

export async function POST(request: Request) {
  return withClient(
    request,
    async (client) => {
      const input = ideasInputSchema.parse(await request.json());
      return jsonOk({ items: await createTopicIdeas(String(client._id), input) }, 201);
    },
    { mutate: true, limit: 10 },
  );
}
