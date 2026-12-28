import { withRequest } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { clientInputSchema, createClient, listClients } from "@/services/clients/client.service";
import { ensureDefaults } from "@/services/settings/settings.service";

export async function GET(request: Request) {
  return withRequest(request, async () => {
    await ensureDefaults();
    return jsonOk(await listClients());
  });
}

export async function POST(request: Request) {
  return withRequest(
    request,
    async () => jsonOk(await createClient(clientInputSchema.parse(await request.json())), 201),
    { mutate: true },
  );
}
