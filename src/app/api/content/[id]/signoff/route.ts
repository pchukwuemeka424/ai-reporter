import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { createSignOffLink } from "@/services/signoff/signoff.service";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return withClient(
    request,
    async (user, client) => {
      const { id } = await context.params;
      return jsonOk(
        await createSignOffLink({
          clientId: String(client._id),
          draftId: id,
          administratorId: user.id,
        }),
      );
    },
    { mutate: true },
  );
}
