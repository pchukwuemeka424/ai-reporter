import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { getEnv } from "@/config/env";
import { getPublicSettings } from "@/services/settings/settings.service";

export async function GET(request: Request) {
  return withClient(request, async (client) => {
    const settings = await getPublicSettings();
    const env = getEnv();
    const agencyApprovers = [
      ...new Set([...(settings.telegramAuthorizedUserIds ?? []), ...env.telegramAuthorizedUserIds]),
    ];

    return jsonOk({
      client: {
        id: String(client._id),
        name: client.name,
        active: Boolean(client.active),
        timezone: client.timezone,
        platforms: client.platforms ?? [],
        approvers: client.approvers ?? [],
      },
      agencyApprovers,
      telegramConfigured: Boolean(settings.credentials?.telegramConfigured),
    });
  });
}
