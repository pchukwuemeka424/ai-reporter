import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { UserError } from "@/lib/errors";
import { startOAuth } from "@/services/publishing/oauth.service";

export async function GET(request: Request, context: { params: Promise<{ platform: string }> }) {
  return withClient(request, async (client) => {
    const { platform } = await context.params;
    if (platform !== "linkedin" && platform !== "facebook") throw new UserError("Unknown platform");
    const url = await startOAuth({ clientId: String(client._id), platform });
    return jsonOk({ url });
  });
}
