import { z } from "zod";
import { withRequest } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { isAutomationEnabled, setAutomationEnabled } from "@/services/automation/control";

export async function GET(request: Request) {
  return withRequest(request, async () => jsonOk({ enabled: await isAutomationEnabled() }), { limit: 120 });
}

export async function POST(request: Request) {
  return withRequest(
    request,
    async () => {
      const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(await request.json());
      return jsonOk(await setAutomationEnabled(enabled, "user"));
    },
    { mutate: true },
  );
}
