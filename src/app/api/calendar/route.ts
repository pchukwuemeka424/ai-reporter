import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { ContentDraft } from "@/models/ContentDraft";
import { Publication } from "@/models/Publication";

export async function GET(request: Request) {
  return withClient(request, async (_user, client) => {
    const url = new URL(request.url);
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const range =
      from && to
        ? { scheduledFor: { $gte: new Date(from), $lt: new Date(to) } }
        : {};
    const publications = await Publication.find({ clientId: client._id, ...range })
      .sort({ scheduledFor: 1 })
      .limit(400)
      .lean();
    const draftIds = publications.map((item) => item.draftId);
    const drafts = await ContentDraft.find({ clientId: client._id, _id: { $in: draftIds } })
      .select("platform status fullContent")
      .lean();
    const byId = new Map(drafts.map((draft) => [String(draft._id), draft]));
    const waiting = await ContentDraft.find({
      clientId: client._id,
      status: { $in: ["approved", "pending_approval"] },
    })
      .sort({ createdAt: -1 })
      .limit(40)
      .select("platform status fullContent createdAt")
      .lean();
    return jsonOk({
      items: publications.map((item) => ({
        ...item,
        draft: byId.get(String(item.draftId)) ?? null,
      })),
      waiting,
    });
  });
}
