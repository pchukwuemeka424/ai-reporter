import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { monthlyReport } from "@/services/reports/report.service";

export async function GET(request: Request) {
  return withClient(request, async (_user, client) => {
    const month = new URL(request.url).searchParams.get("month") ?? new Date().toISOString().slice(0, 7);
    return jsonOk(await monthlyReport(String(client._id), month));
  });
}
