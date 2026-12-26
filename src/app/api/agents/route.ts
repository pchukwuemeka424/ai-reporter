import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { AgentRun } from "@/models/AgentRun";

export async function GET(request: Request) {
  return withClient(request, async (_user, client) => {
    const url = new URL(request.url);
    const page = Number(url.searchParams.get("page") ?? 1);
    const limit = Math.min(Number(url.searchParams.get("limit") ?? 30), 100);
    const clientId = String(client._id);
    const [items, total] = await Promise.all([
      AgentRun.find({ clientId }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      AgentRun.countDocuments({ clientId }),
    ]);
    return jsonOk({ items, total, page, limit });
  });
}
