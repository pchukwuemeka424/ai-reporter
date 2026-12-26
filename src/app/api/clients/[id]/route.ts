import { withAuth } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { requireAdmin } from "@/lib/auth/guards";
import { clientInputSchema, getClient, updateClient } from "@/services/clients/client.service";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return withAuth(request, async () => {
    const { id } = await context.params;
    return jsonOk(await getClient(id));
  });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return withAuth(
    request,
    async () => {
      await requireAdmin();
      const { id } = await context.params;
      return jsonOk(await updateClient(id, clientInputSchema.parse(await request.json())));
    },
    { mutate: true },
  );
}
