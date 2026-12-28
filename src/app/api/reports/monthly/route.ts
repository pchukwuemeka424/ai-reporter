import { formatInTimeZone } from "date-fns-tz";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { monthlyReport } from "@/services/reports/report.service";

export async function GET(request: Request) {
  return withClient(request, async (client) => {
    const month =
      new URL(request.url).searchParams.get("month") ??
      formatInTimeZone(new Date(), client.timezone || "Europe/London", "yyyy-MM");
    return jsonOk(await monthlyReport(String(client._id), month));
  });
}
