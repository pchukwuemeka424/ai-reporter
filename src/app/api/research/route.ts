import { withAuth } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { connectDatabase } from "@/lib/database/connection";
import { ResearchSource } from "@/models/ResearchSource";
import { ResearchSourceRegistry } from "@/models/ResearchSourceRegistry";
import { Topic } from "@/models/Topic";

export async function GET(request: Request) {
  return withAuth(request, async () => {
    await connectDatabase();
    const [sources, registry, topics] = await Promise.all([
      ResearchSource.find().sort({ retrievedAt: -1 }).limit(50).lean(),
      ResearchSourceRegistry.find().sort({ name: 1 }).lean(),
      Topic.find().sort({ createdAt: -1 }).limit(20).lean(),
    ]);
    return jsonOk({ sources, registry, topics });
  });
}
