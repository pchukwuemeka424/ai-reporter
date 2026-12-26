import { withAuth } from "@/lib/api/guarded";
import { jsonError, jsonOk } from "@/lib/api/http";
import { connectDatabase } from "@/lib/database/connection";
import { ContentDraft } from "@/models/ContentDraft";
import { EditorialFeedback } from "@/models/EditorialFeedback";
import { ContentApproval } from "@/models/ContentApproval";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return withAuth(request, async () => {
    await connectDatabase();
    const { id } = await context.params;
    const draft = await ContentDraft.findById(id).populate("topicId").lean();
    if (!draft) return jsonError("Draft not found", 404);
    const [revisions, approvals] = await Promise.all([
      EditorialFeedback.find({ draftId: id }).sort({ createdAt: -1 }).lean(),
      ContentApproval.find({ contentId: id }).sort({ timestamp: -1 }).lean(),
    ]);
    return jsonOk({ draft, revisions, approvals });
  });
}
