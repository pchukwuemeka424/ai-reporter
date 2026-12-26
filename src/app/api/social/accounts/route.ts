import { z } from "zod";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { listPendingPages, listSocialAccounts, saveChosenPage } from "@/services/publishing/oauth.service";

export async function GET(request: Request) {
  return withClient(request, async (_user, client) => {
    const pending = new URL(request.url).searchParams.get("pending");
    const accounts = await listSocialAccounts(String(client._id));
    const pages = pending ? await listPendingPages(String(client._id), pending) : null;
    return jsonOk({ accounts, pending: pages });
  });
}

export async function POST(request: Request) {
  return withClient(
    request,
    async (user, client) => {
      const body = z.object({ pendingId: z.string(), pageId: z.string() }).parse(await request.json());
      await saveChosenPage({ clientId: String(client._id), userId: user.id, ...body });
      return jsonOk({ saved: true });
    },
    { mutate: true, admin: true },
  );
}
