import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { listDrafts } from "@/services/content/content.service";

export async function GET(request: Request) {
  return withClient(request, async (_user, client) => {
    const url = new URL(request.url);
    return jsonOk(
      await listDrafts({
        clientId: String(client._id),
        status: url.searchParams.get("status") ?? undefined,
        platform: url.searchParams.get("platform") ?? undefined,
        page: Number(url.searchParams.get("page") ?? 1),
        limit: Number(url.searchParams.get("limit") ?? 20),
      }),
    );
  });
}
