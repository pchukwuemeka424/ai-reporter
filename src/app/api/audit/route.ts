import { withRequest } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { connectDatabase } from "@/lib/database/connection";
import { AuditLog } from "@/models/AuditLog";

export async function GET(request: Request) {
  return withRequest(request, async () => {
    await connectDatabase();
    const items = await AuditLog.find().sort({ createdAt: -1 }).limit(100).lean();
    return jsonOk({ items });
  });
}
