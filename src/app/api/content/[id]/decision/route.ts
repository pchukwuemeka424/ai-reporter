import { z } from "zod";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { applyApprovalDecision, markManuallyPublished } from "@/services/approvals/approval.service";

const schema = z.object({
  decision: z.enum(["approve", "edit", "regenerate", "reject", "publish"]),
  notes: z.string().optional(),
  publishedAt: z.string().optional(),
  platform: z.string().optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return withClient(
    request,
    async (user, client) => {
      const { id } = await context.params;
      const body = schema.parse(await request.json());
      const clientId = String(client._id);
      if (body.decision === "publish") {
        return jsonOk(
          await markManuallyPublished({
            draftId: id,
            clientId,
            publishedAt: body.publishedAt ? new Date(body.publishedAt) : new Date(),
            platform: body.platform ?? "facebook",
            administratorId: user.id,
          }),
        );
      }
      return jsonOk(
        await applyApprovalDecision({
          draftId: id,
          clientId,
          decision: body.decision,
          administratorId: user.id,
          notes: body.notes,
        }),
      );
    },
    { mutate: true },
  );
}
