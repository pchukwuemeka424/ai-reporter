import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { loadCalendar } from "@/services/content/calendar.service";

export async function GET(request: Request) {
  return withClient(request, async (client) => {
    const params = new URL(request.url).searchParams;
    return jsonOk(await loadCalendar(client, { month: params.get("month"), from: params.get("from"), to: params.get("to") }));
  });
}
