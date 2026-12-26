import { z } from "zod";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { Publication } from "@/models/Publication";
import { resolvePublication } from "@/services/publishing/publish.service";

export async function GET(request: Request) {
  return withClient(request, async (_user, client) => {
    const items = await Publication.find({ clientId: client._id }).sort({ scheduledFor: -1 }).limit(100).lean();
    return jsonOk({ items });
  });
}

export async function POST(request: Request) {
  return withClient(
    request,
    async (user, client) => {
      const body = z
        .object({ publicationId: z.string(), outcome: z.enum(["posted", "not_posted"]) })
        .parse(await request.json());
      return jsonOk(
        await resolvePublication({
          clientId: String(client._id),
          publicationId: body.publicationId,
          outcome: body.outcome,
          administratorId: user.id,
        }),
      );
    },
    { mutate: true },
  );
}

export async function PATCH(request: Request) {
  return withClient(
    request,
    async (_user, client) => {
      const body = z.object({ publicationId: z.string(), scheduledFor: z.string() }).parse(await request.json());
      const { reschedulePublication } = await import("@/services/publishing/publish.service");
      return jsonOk(
        await reschedulePublication({
          clientId: String(client._id),
          publicationId: body.publicationId,
          scheduledFor: new Date(body.scheduledFor),
        }),
      );
    },
    { mutate: true },
  );
}
