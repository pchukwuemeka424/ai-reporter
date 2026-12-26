import { z } from "zod";
import { withAuth } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { connectDatabase } from "@/lib/database/connection";
import { ContentAnalytics } from "@/models/ContentAnalytics";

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
  return withAuth(request, async () => {
    await connectDatabase();
    const items = await ContentAnalytics.find().sort({ publishedAt: -1 }).limit(100).lean();
    const byPlatform = {
      facebook: items.filter((item) => item.platform === "facebook"),
      linkedin: items.filter((item) => item.platform === "linkedin"),
    };
    return jsonOk({ items, byPlatform });
  });
}

export async function POST(request: Request) {
  return withAuth(
    request,
    async (user) => {
      await connectDatabase();
      const body = schema.parse(await request.json());
      const engagementRate =
        body.impressions > 0
          ? ((body.reactions + body.comments + body.shares) / body.impressions) * 100
          : 0;
      const created = await ContentAnalytics.create({
        ...body,
        publishedAt: new Date(body.publishedAt),
        engagementRate,
        recordedBy: user.id,
      });
      return jsonOk(created);
    },
    { mutate: true },
  );
}
