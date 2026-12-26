import { withAuth } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { connectDatabase } from "@/lib/database/connection";
import { AgentRun } from "@/models/AgentRun";

export async function GET(request: Request) {
  return withAuth(request, async () => {
    await connectDatabase();
    const url = new URL(request.url);
    const page = Number(url.searchParams.get("page") ?? 1);
    const limit = Math.min(Number(url.searchParams.get("limit") ?? 30), 100);
    const [items, total] = await Promise.all([
      AgentRun.find().sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      AgentRun.countDocuments(),
    ]);
    return jsonOk({ items, total, page, limit });
  });
}
