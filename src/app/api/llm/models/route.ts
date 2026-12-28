import { withRequest } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { listProviderModels } from "@/lib/llm/models";
import { connectDatabase } from "@/lib/database/connection";

export async function GET(request: Request) {
  return withRequest(request, async () => {
    await connectDatabase();
    const provider = new URL(request.url).searchParams.get("provider");
    return jsonOk(await listProviderModels(provider));
  });
}
