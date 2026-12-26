import { withAuth } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { requireAdmin } from "@/lib/auth/guards";
import { clientInputSchema, createClient, listClients } from "@/services/clients/client.service";

export async function GET(request: Request) {
  return withAuth(request, async () => jsonOk(await listClients()));
}

export async function POST(request: Request) {
  return withAuth(
    request,
    async () => {
      await requireAdmin();
      return jsonOk(await createClient(clientInputSchema.parse(await request.json())), 201);
    },
    { mutate: true },
  );
}
