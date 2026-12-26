import { withAuth } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { connectDatabase } from "@/lib/database/connection";
import { Topic } from "@/models/Topic";

export async function GET(request: Request) {
  return withAuth(request, async () => {
    await connectDatabase();
    const url = new URL(request.url);
    const page = Number(url.searchParams.get("page") ?? 1);
    const limit = Math.min(Number(url.searchParams.get("limit") ?? 20), 100);
    const [items, total] = await Promise.all([
      Topic.find().sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Topic.countDocuments(),
    ]);
    return jsonOk({ items, total, page, limit });
  });
}
