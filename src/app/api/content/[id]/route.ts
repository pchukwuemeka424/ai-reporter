import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { getDraftForClient } from "@/services/content/content.service";
import { EditorialFeedback } from "@/models/EditorialFeedback";
import { ContentApproval } from "@/models/ContentApproval";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return withClient(request, async (_user, client) => {
    const { id } = await context.params;
    const clientId = String(client._id);
    const draft = await getDraftForClient(clientId, id);
    const [revisions, approvals] = await Promise.all([
      EditorialFeedback.find({ clientId, draftId: id }).sort({ createdAt: -1 }).lean(),
      ContentApproval.find({ clientId, contentId: id }).sort({ timestamp: -1 }).lean(),
    ]);
    return jsonOk({ draft, revisions, approvals });
  });
}
