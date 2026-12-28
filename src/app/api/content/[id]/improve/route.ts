import { after } from "next/server";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { getImprovement, requestImprovement, runImprovement } from "@/services/content/improvement.service";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return withClient(
    request,
    async (client) => {
      const { id } = await context.params;
      return jsonOk(await getImprovement(String(client._id), id));
    },
    { limit: 240 },
  );
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return withClient(
    request,
    async (client) => {
      const { id } = await context.params;
      const clientId = String(client._id);
      const { id: improvementId } = await requestImprovement(clientId, id);
      after(() => runImprovement(clientId, id, improvementId));
      return jsonOk({ status: "running" }, 202);
    },
    { mutate: true },
  );
}
