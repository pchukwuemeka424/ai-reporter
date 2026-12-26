import { z } from "zod";
import { withAuth } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { applyApprovalDecision, markManuallyPublished } from "@/services/approvals/approval.service";

const schema = z.object({
  decision: z.enum(["approve", "edit", "regenerate", "reject", "publish"]),
  notes: z.string().optional(),
  publishedAt: z.string().optional(),
  platform: z.string().optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return withAuth(
    request,
    async (user) => {
      const { id } = await context.params;
      const body = schema.parse(await request.json());
      if (body.decision === "publish") {
        const draft = await markManuallyPublished({
          draftId: id,
          publishedAt: body.publishedAt ? new Date(body.publishedAt) : new Date(),
          platform: body.platform ?? "facebook",
          administratorId: user.id,
        });
        return jsonOk(draft);
      }
      const result = await applyApprovalDecision({
        draftId: id,
        decision: body.decision,
        administratorId: user.id,
        notes: body.notes,
      });
      return jsonOk(result);
    },
    { mutate: true },
  );
}
