import { z } from "zod";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { editDraftText, getDraftForClient, listDraftVersions } from "@/services/content/content.service";
import { deleteDraft, moveDraft } from "@/services/approvals/approval.service";
import { EditorialFeedback } from "@/models/EditorialFeedback";
import { ContentApproval } from "@/models/ContentApproval";
import { Publication } from "@/models/Publication";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  return withClient(request, async (client) => {
    const { id } = await context.params;
    const clientId = String(client._id);
    const draft = await getDraftForClient(clientId, id);
    const [revisions, approvals, versions, publications] = await Promise.all([
      EditorialFeedback.find({ clientId, draftId: id }).sort({ createdAt: -1 }).lean(),
      ContentApproval.find({ clientId, contentId: id }).sort({ timestamp: -1 }).lean(),
      listDraftVersions(clientId, id),
      Publication.find({ clientId, draftId: id }).select("platform status scheduledFor publishedAt externalUrl error method").lean(),
    ]);
    return jsonOk({ draft, revisions, approvals, versions, publications });
  });
}

const patchSchema = z.union([
  z.object({ fullContent: z.string().min(1).max(8000) }),
  z.object({ scheduledDate: z.string() }),
]);

export async function PATCH(request: Request, context: Context) {
  return withClient(
    request,
    async (client) => {
      const { id } = await context.params;
      const body = patchSchema.parse(await request.json());
      const clientId = String(client._id);
      if ("scheduledDate" in body) return jsonOk(await moveDraft({ clientId, draftId: id, date: body.scheduledDate }));
      return jsonOk(await editDraftText({ clientId, draftId: id, fullContent: body.fullContent }));
    },
    { mutate: true },
  );
}

export async function DELETE(request: Request, context: Context) {
  return withClient(
    request,
    async (client) => {
      const { id } = await context.params;
      await deleteDraft({ clientId: String(client._id), draftId: id });
      return jsonOk({ deleted: true });
    },
    { mutate: true },
  );
}
