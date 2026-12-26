import { z } from "zod";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { editDraftText, getDraftForClient, listDraftVersions } from "@/services/content/content.service";
import { EditorialFeedback } from "@/models/EditorialFeedback";
import { ContentApproval } from "@/models/ContentApproval";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return withClient(request, async (_user, client) => {
    const { id } = await context.params;
    const clientId = String(client._id);
    const draft = await getDraftForClient(clientId, id);
    const [revisions, approvals, versions] = await Promise.all([
      EditorialFeedback.find({ clientId, draftId: id }).sort({ createdAt: -1 }).lean(),
      ContentApproval.find({ clientId, contentId: id }).sort({ timestamp: -1 }).lean(),
      listDraftVersions(clientId, id),
    ]);
    return jsonOk({ draft, revisions, approvals, versions });
  });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return withClient(
    request,
    async (user, client) => {
      const { id } = await context.params;
      const body = z.object({ fullContent: z.string().min(1).max(8000) }).parse(await request.json());
      return jsonOk(
        await editDraftText({
          clientId: String(client._id),
          draftId: id,
          fullContent: body.fullContent,
          administratorId: user.id,
        }),
      );
    },
    { mutate: true },
  );
}
