import { z } from "zod";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { UserError } from "@/lib/errors";
import { ContentAnalytics } from "@/models/ContentAnalytics";
import { ContentDraft } from "@/models/ContentDraft";

const schema = z.object({
  draftId: z.string(),
  platform: z.enum(["facebook", "linkedin"]),
  publishedAt: z.string(),
  reactions: z.number().nonnegative(),
  comments: z.number().nonnegative(),
  shares: z.number().nonnegative(),
  impressions: z.number().nonnegative(),
  reach: z.number().nonnegative(),
  notes: z.string().optional(),
});

export async function GET(request: Request) {
  return withClient(request, async (_user, client) => {
    const items = await ContentAnalytics.find({ clientId: client._id }).sort({ publishedAt: -1 }).limit(100).lean();
    return jsonOk({
      items,
      byPlatform: {
        facebook: items.filter((item) => item.platform === "facebook"),
        linkedin: items.filter((item) => item.platform === "linkedin"),
      },
    });
  });
}

export async function POST(request: Request) {
  return withClient(
    request,
    async (user, client) => {
      const body = schema.parse(await request.json());
      const draft = await ContentDraft.findOne({ _id: body.draftId, clientId: client._id });
      if (!draft) throw new UserError("Draft not found", 404);
      const engagementRate =
        body.impressions > 0 ? ((body.reactions + body.comments + body.shares) / body.impressions) * 100 : 0;
      const created = await ContentAnalytics.create({
        ...body,
        clientId: client._id,
        publishedAt: new Date(body.publishedAt),
        engagementRate,
        recordedBy: user.id,
      });
      return jsonOk(created);
    },
    { mutate: true },
  );
}
