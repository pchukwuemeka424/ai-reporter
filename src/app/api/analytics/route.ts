import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { z } from "zod";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { UserError } from "@/lib/errors";
import { AgentRun } from "@/models/AgentRun";
import { ContentAnalytics } from "@/models/ContentAnalytics";
import { ContentDraft } from "@/models/ContentDraft";
import { ContentPillar } from "@/models/ContentPillar";
import { Topic } from "@/models/Topic";
import { clientCostBetween } from "@/services/costs/cost.service";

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

function monthBounds(month: string, timeZone: string) {
  const start = fromZonedTime(`${month}-01T00:00:00`, timeZone);
  const [year, monthNumber] = month.split("-").map(Number);
  const next = monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, "0")}`;
  const previous = monthNumber === 1 ? `${year - 1}-12` : `${year}-${String(monthNumber - 1).padStart(2, "0")}`;
  return {
    start,
    end: fromZonedTime(`${next}-01T00:00:00`, timeZone),
    previousStart: fromZonedTime(`${previous}-01T00:00:00`, timeZone),
    previousMonth: previous,
    daysInMonth: new Date(Date.UTC(year, monthNumber, 0)).getUTCDate(),
  };
}

function changePct(current: number, previous: number) {
  if (previous === 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

function engagementOf(item: { reactions?: number; comments?: number; shares?: number }) {
  return (item.reactions ?? 0) + (item.comments ?? 0) + (item.shares ?? 0);
}

function rateOf(engagement: number, impressions: number) {
  return impressions > 0 ? (engagement / impressions) * 100 : 0;
}

function reachOf(item?: { reach?: number; impressions?: number } | null) {
  if (!item) return 0;
  return item.reach || item.impressions || 0;
}

function topicIdOf(topicId: unknown) {
  if (!topicId) return "";
  if (typeof topicId === "object" && topicId !== null && "_id" in topicId) return String((topicId as { _id: unknown })._id);
  return String(topicId);
}

function latestMetricsByDraft(
  records: Array<{
    draftId: unknown;
    platform: string;
    publishedAt: Date;
    reactions?: number;
    comments?: number;
    shares?: number;
    impressions?: number;
    reach?: number;
    engagementRate?: number;
    createdAt?: Date;
  }>,
) {
  const latest = new Map<string, (typeof records)[number]>();
  for (const record of records) {
    const key = String(record.draftId);
    const current = latest.get(key);
    const currentTime = current?.createdAt?.getTime() ?? current?.publishedAt.getTime() ?? 0;
    const nextTime = record.createdAt?.getTime() ?? record.publishedAt.getTime();
    if (!current || nextTime >= currentTime) latest.set(key, record);
  }
  return latest;
}

export async function GET(request: Request) {
  return withClient(request, async (client) => {
    const clientId = String(client._id);
    const timeZone = client.timezone || "Europe/London";
    const url = new URL(request.url);
    const month = url.searchParams.get("month") || formatInTimeZone(new Date(), timeZone, "yyyy-MM");
    if (!/^\d{4}-\d{2}$/.test(month)) throw new UserError("Use a month like 2026-12");
    const range = monthBounds(month, timeZone);
    const publishedFilter = { clientId, status: { $in: ["published", "manually_published"] } };

    const [items, publishedDrafts, previousDrafts, allPublishedDrafts, pillars, runs, previousCost] = await Promise.all([
      ContentAnalytics.find({ clientId: client._id }).sort({ publishedAt: -1 }).limit(100).lean(),
      ContentDraft.find({
        ...publishedFilter,
        publishedAt: { $gte: range.start, $lt: range.end },
      })
        .sort({ publishedAt: -1 })
        .lean(),
      ContentDraft.find({
        ...publishedFilter,
        publishedAt: { $gte: range.previousStart, $lt: range.start },
      }).lean(),
      ContentDraft.find(publishedFilter).sort({ publishedAt: -1 }).limit(100).lean(),
      ContentPillar.find().lean(),
      AgentRun.find({ clientId, createdAt: { $gte: range.start, $lt: range.end } })
        .select("model tokenUsage estimatedCostUsd")
        .lean(),
      clientCostBetween(clientId, range.previousStart, range.start),
    ]);

    const topicIds = [
      ...new Set(
        [...publishedDrafts, ...allPublishedDrafts]
          .map((draft) => topicIdOf(draft.topicId))
          .filter(Boolean),
      ),
    ];
    const draftIds = [...publishedDrafts, ...previousDrafts].map((draft) => draft._id);
    const [topics, analyticsRecords] = await Promise.all([
      topicIds.length ? Topic.find({ clientId, _id: { $in: topicIds } }).lean() : [],
      draftIds.length ? ContentAnalytics.find({ clientId, draftId: { $in: draftIds } }).lean() : [],
    ]);

    const topicById = new Map(topics.map((topic) => [String(topic._id), topic]));
    const pillarName = new Map(pillars.map((pillar) => [pillar.key, pillar.name]));
    const metricsByDraft = latestMetricsByDraft(analyticsRecords);
    const currentMetrics = publishedDrafts.flatMap((draft) => {
      const metrics = metricsByDraft.get(String(draft._id));
      return metrics ? [metrics] : [];
    });
    const previousMetrics = previousDrafts.flatMap((draft) => {
      const metrics = metricsByDraft.get(String(draft._id));
      return metrics ? [metrics] : [];
    });

    const engagement = currentMetrics.reduce((sum, item) => sum + engagementOf(item), 0);
    const previousEngagement = previousMetrics.reduce((sum, item) => sum + engagementOf(item), 0);
    const reach = currentMetrics.reduce((sum, item) => sum + reachOf(item), 0);
    const previousReach = previousMetrics.reduce((sum, item) => sum + reachOf(item), 0);
    const impressions = currentMetrics.reduce((sum, item) => sum + (item.impressions ?? 0), 0);
    const previousImpressions = previousMetrics.reduce((sum, item) => sum + (item.impressions ?? 0), 0);
    const engagementRate = rateOf(engagement, impressions);
    const previousRate = rateOf(previousEngagement, previousImpressions);
    const aiCostUsd = await clientCostBetween(clientId, range.start, range.end);

    const trend = Array.from({ length: range.daysInMonth }, (_, index) => {
      const day = `${month}-${String(index + 1).padStart(2, "0")}`;
      const dayDrafts = publishedDrafts.filter(
        (draft) => draft.publishedAt && formatInTimeZone(draft.publishedAt, timeZone, "yyyy-MM-dd") === day,
      );
      const dayMetrics = dayDrafts.flatMap((draft) => {
        const metrics = metricsByDraft.get(String(draft._id));
        return metrics ? [{ ...metrics, platform: draft.platform }] : [];
      });
      return {
        date: day,
        label: `${index + 1} ${formatInTimeZone(fromZonedTime(`${day}T12:00:00`, timeZone), timeZone, "MMM")}`,
        facebook: dayMetrics.filter((item) => item.platform === "facebook").reduce((sum, item) => sum + engagementOf(item), 0),
        linkedin: dayMetrics.filter((item) => item.platform === "linkedin").reduce((sum, item) => sum + engagementOf(item), 0),
      };
    });

    const platforms = (["facebook", "linkedin"] as const).map((platform) => {
      const platformDrafts = publishedDrafts.filter((draft) => draft.platform === platform);
      const platformMetrics = platformDrafts.flatMap((draft) => {
        const metrics = metricsByDraft.get(String(draft._id));
        return metrics ? [metrics] : [];
      });
      const platformEngagement = platformMetrics.reduce((sum, item) => sum + engagementOf(item), 0);
      const platformImpressions = platformMetrics.reduce((sum, item) => sum + (item.impressions ?? 0), 0);
      return {
        platform,
        posts: platformDrafts.length,
        engagement: platformEngagement,
        reach: platformMetrics.reduce((sum, item) => sum + reachOf(item), 0),
        engagementRate: rateOf(platformEngagement, platformImpressions),
      };
    });

    const pillarCounts = new Map<string, number>();
    for (const draft of publishedDrafts) {
      const topic = topicById.get(topicIdOf(draft.topicId));
      const key = topic?.pillarKey || "unassigned";
      pillarCounts.set(key, (pillarCounts.get(key) ?? 0) + 1);
    }
    const pillarPerformance = [...pillarCounts.entries()]
      .map(([key, count]) => ({
        key,
        name: pillarName.get(key) ?? (key === "unassigned" ? "Unassigned" : key),
        count,
        percent: publishedDrafts.length ? Math.round((count / publishedDrafts.length) * 100) : 0,
      }))
      .sort((a, b) => b.count - a.count);

    const posts = publishedDrafts.map((draft) => {
      const topic = topicById.get(topicIdOf(draft.topicId));
      const metrics = metricsByDraft.get(String(draft._id));
      const postEngagement = metrics ? engagementOf(metrics) : 0;
      return {
        id: String(draft._id),
        title: topic?.title || draft.title || "Untitled draft",
        pillarKey: topic?.pillarKey || "",
        pillarName: topic?.pillarKey ? (pillarName.get(topic.pillarKey) ?? topic.pillarKey) : "Unassigned",
        platform: draft.platform,
        publishedAt: draft.publishedAt,
        engagement: postEngagement,
        reach: reachOf(metrics),
        engagementRate: metrics?.engagementRate ?? 0,
        recorded: Boolean(metrics),
      };
    });

    const topicEngagement = new Map<string, { title: string; engagement: number; recorded: boolean }>();
    for (const post of posts) {
      const current = topicEngagement.get(post.title) ?? { title: post.title, engagement: 0, recorded: false };
      current.engagement += post.engagement;
      current.recorded = current.recorded || post.recorded;
      topicEngagement.set(post.title, current);
    }

    const tokens = runs.reduce((sum, run) => sum + (run.tokenUsage?.totalTokens ?? 0), 0);
    const modelCounts = new Map<string, number>();
    for (const run of runs) {
      if (!run.model) continue;
      modelCounts.set(run.model, (modelCounts.get(run.model) ?? 0) + 1);
    }
    const topModel = [...modelCounts.entries()].sort((a, b) => b[1] - a[1])[0];

    return jsonOk({
      items,
      byPlatform: {
        facebook: items.filter((item) => item.platform === "facebook"),
        linkedin: items.filter((item) => item.platform === "linkedin"),
      },
      month,
      stats: {
        publishedPosts: publishedDrafts.length,
        publishedChangePct: changePct(publishedDrafts.length, previousDrafts.length),
        engagement,
        engagementChangePct: changePct(engagement, previousEngagement),
        reach,
        reachChangePct: changePct(reach, previousReach),
        engagementRate,
        engagementRateDelta: previousImpressions === 0 ? null : Number((engagementRate - previousRate).toFixed(2)),
        aiCostUsd,
        aiCostChangePct: changePct(aiCostUsd, previousCost),
      },
      trend,
      platforms,
      pillarPerformance,
      posts,
      topTopics: [...topicEngagement.values()]
        .filter((topic) => topic.recorded)
        .sort((a, b) => b.engagement - a.engagement)
        .slice(0, 8)
        .map(({ title, engagement: topicEngagementValue }) => ({ title, engagement: topicEngagementValue })),
      usage: {
        tokens,
        costUsd: aiCostUsd,
        costPerPost: publishedDrafts.length ? aiCostUsd / publishedDrafts.length : 0,
        topModel: topModel ? topModel[0] : "",
        topModelShare: topModel && runs.length ? Math.round((topModel[1] / runs.length) * 100) : 0,
      },
      recordableDrafts: allPublishedDrafts.map((draft) => {
        const topic = topicById.get(topicIdOf(draft.topicId));
        return {
          id: String(draft._id),
          platform: draft.platform,
          title: topic?.title || draft.title || "Untitled draft",
          publishedAt: draft.publishedAt,
        };
      }),
    });
  });
}

export async function POST(request: Request) {
  return withClient(
    request,
    async (client) => {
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
      });
      return jsonOk(created);
    },
    { mutate: true },
  );
}
