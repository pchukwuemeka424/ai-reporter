import { connectDatabase } from "@/lib/database/connection";
import { UserError } from "@/lib/errors";
import { Client } from "@/models/Client";
import { ContentAnalytics } from "@/models/ContentAnalytics";
import { ContentDraft } from "@/models/ContentDraft";
import { Topic } from "@/models/Topic";
import { clientCostBetween } from "@/services/costs/cost.service";

export async function monthlyReport(clientId: string, month: string) {
  await connectDatabase();
  if (!/^\d{4}-\d{2}$/.test(month)) throw new UserError("Use a month like 2026-12");
  const start = new Date(`${month}-01T00:00:00.000Z`);
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);

  const client = await Client.findById(clientId).lean();
  if (!client) throw new UserError("Client not found", 404);

  const drafts = await ContentDraft.find({
    clientId,
    status: { $in: ["published", "manually_published"] },
    publishedAt: { $gte: start, $lt: end },
  })
    .populate("topicId")
    .sort({ publishedAt: 1 })
    .lean();

  const analytics = await ContentAnalytics.find({
    clientId,
    publishedAt: { $gte: start, $lt: end },
  }).lean();

  const topicIds = [
    ...new Set(
      drafts.flatMap((draft) => {
        const topic = draft.topicId as { _id?: unknown } | string | null;
        const id = topic && typeof topic === "object" ? topic._id : topic;
        return id ? [String(id)] : [];
      }),
    ),
  ];
  const topics = topicIds.length ? await Topic.find({ clientId, _id: { $in: topicIds } }).lean() : [];
  const topicCounts = new Map<string, number>();
  for (const draft of drafts) {
    const title =
      typeof draft.topicId === "object" && draft.topicId && "title" in draft.topicId
        ? String((draft.topicId as { title?: string }).title)
        : "Untitled";
    topicCounts.set(title, (topicCounts.get(title) ?? 0) + 1);
  }

  const sources = new Map<string, { title: string; url: string; publisher: string }>();
  for (const draft of drafts) {
    for (const source of draft.sourceReferences ?? []) {
      if (source.url) sources.set(source.url, { title: source.title ?? source.url, url: source.url, publisher: source.publisher ?? "" });
    }
  }

  const metrics = analytics.reduce(
    (sum, item) => ({
      reactions: sum.reactions + (item.reactions ?? 0),
      comments: sum.comments + (item.comments ?? 0),
      shares: sum.shares + (item.shares ?? 0),
      impressions: sum.impressions + (item.impressions ?? 0),
    }),
    { reactions: 0, comments: 0, shares: 0, impressions: 0 },
  );

  const aiCostUsd = await clientCostBetween(clientId, start, end);
  const monthlyFee = client.monthlyFee ?? 0;

  return {
    clientName: client.name,
    month,
    posts: drafts.map((draft) => ({
      id: String(draft._id),
      platform: draft.platform,
      publishedAt: draft.publishedAt,
      status: draft.status,
      excerpt: draft.fullContent.slice(0, 180),
    })),
    metrics,
    topTopics: [...topicCounts.entries()]
      .map(([title, count]) => ({ title, count }))
      .sort((a, b) => b.count - a.count),
    sources: [...sources.values()],
    aiCostUsd,
    monthlyFee,
    marginUsd: monthlyFee - aiCostUsd,
    topicCount: topics.length,
  };
}
