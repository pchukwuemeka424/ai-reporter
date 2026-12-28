import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { HIDDEN_TOPIC_STATUSES } from "@/config/defaults";
import { connectDatabase } from "@/lib/database/connection";
import { UserError } from "@/lib/errors";
import { Client } from "@/models/Client";
import { ContentAnalytics } from "@/models/ContentAnalytics";
import { ContentDraft } from "@/models/ContentDraft";
import { ContentPillar } from "@/models/ContentPillar";
import { ResearchSource } from "@/models/ResearchSource";
import { Topic } from "@/models/Topic";
import { clientCostBetween } from "@/services/costs/cost.service";
import { getAppName } from "@/services/settings/settings.service";

function monthBounds(month: string, timeZone: string) {
  const start = fromZonedTime(`${month}-01T00:00:00`, timeZone);
  const [year, monthNumber] = month.split("-").map(Number);
  const next = monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, "0")}`;
  const previous = monthNumber === 1 ? `${year - 1}-12` : `${year}-${String(monthNumber - 1).padStart(2, "0")}`;
  const nextStart = fromZonedTime(`${next}-01T00:00:00`, timeZone);
  const [nextYear, nextMonthNumber] = next.split("-").map(Number);
  const afterNext =
    nextMonthNumber === 12 ? `${nextYear + 1}-01` : `${nextYear}-${String(nextMonthNumber + 1).padStart(2, "0")}`;
  return {
    start,
    end: nextStart,
    previousStart: fromZonedTime(`${previous}-01T00:00:00`, timeZone),
    previousMonth: previous,
    nextMonth: next,
    nextEnd: fromZonedTime(`${afterNext}-01T00:00:00`, timeZone),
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

function monthLabel(month: string, timeZone: string) {
  return formatInTimeZone(fromZonedTime(`${month}-01T12:00:00`, timeZone), timeZone, "MMMM yyyy");
}

function shortMonth(month: string, timeZone: string) {
  return formatInTimeZone(fromZonedTime(`${month}-01T12:00:00`, timeZone), timeZone, "MMM");
}

export async function monthlyReport(clientId: string, month: string) {
  await connectDatabase();
  if (!/^\d{4}-\d{2}$/.test(month)) throw new UserError("Use a month like 2026-12");

  const client = await Client.findById(clientId).lean();
  if (!client) throw new UserError("Client not found", 404);
  const appName = await getAppName();
  const timeZone = client.timezone || "Europe/London";
  const range = monthBounds(month, timeZone);
  const publishedFilter = { clientId, status: { $in: ["published", "manually_published"] } };

  const [drafts, previousDrafts, pillars, nextMonthTopics] = await Promise.all([
    ContentDraft.find({
      ...publishedFilter,
      publishedAt: { $gte: range.start, $lt: range.end },
    })
      .sort({ publishedAt: 1 })
      .lean(),
    ContentDraft.find({
      ...publishedFilter,
      publishedAt: { $gte: range.previousStart, $lt: range.start },
    }).lean(),
    ContentPillar.find().lean(),
    Topic.find({
      clientId,
      researchDate: { $gte: range.end, $lt: range.nextEnd },
      status: { $nin: HIDDEN_TOPIC_STATUSES },
    })
      .select("title pillarKey")
      .lean(),
  ]);

  const topicIds = [...new Set([...drafts, ...previousDrafts].map((draft) => topicIdOf(draft.topicId)).filter(Boolean))];
  const draftIds = [...drafts, ...previousDrafts].map((draft) => draft._id);
  const [topics, analyticsRecords] = await Promise.all([
    topicIds.length ? Topic.find({ clientId, _id: { $in: topicIds } }).lean() : [],
    draftIds.length ? ContentAnalytics.find({ clientId, draftId: { $in: draftIds } }).lean() : [],
  ]);
  const topicById = new Map(topics.map((topic) => [String(topic._id), topic]));
  const citedSourceIds = [...new Set(topics.flatMap((topic) => (topic.sourceIds ?? []).map((id: unknown) => String(id))))];
  const citedSources = citedSourceIds.length ? await ResearchSource.find({ _id: { $in: citedSourceIds } }).lean() : [];
  const citedById = new Map(citedSources.map((source) => [String(source._id), source]));
  const pillarName = new Map(pillars.map((pillar) => [pillar.key, pillar.name]));
  const metricsByDraft = latestMetricsByDraft(analyticsRecords);

  const currentMetrics = drafts.flatMap((draft) => {
    const metrics = metricsByDraft.get(String(draft._id));
    return metrics ? [metrics] : [];
  });
  const previousMetrics = previousDrafts.flatMap((draft) => {
    const metrics = metricsByDraft.get(String(draft._id));
    return metrics ? [metrics] : [];
  });

  const reactions = currentMetrics.reduce((sum, item) => sum + (item.reactions ?? 0), 0);
  const comments = currentMetrics.reduce((sum, item) => sum + (item.comments ?? 0), 0);
  const shares = currentMetrics.reduce((sum, item) => sum + (item.shares ?? 0), 0);
  const impressions = currentMetrics.reduce((sum, item) => sum + (item.impressions ?? 0), 0);
  const previousImpressions = previousMetrics.reduce((sum, item) => sum + (item.impressions ?? 0), 0);
  const engagement = currentMetrics.reduce((sum, item) => sum + engagementOf(item), 0);
  const previousEngagement = previousMetrics.reduce((sum, item) => sum + engagementOf(item), 0);
  const reach = currentMetrics.reduce((sum, item) => sum + reachOf(item), 0);
  const previousReach = previousMetrics.reduce((sum, item) => sum + reachOf(item), 0);
  const impressionsOrReach = impressions || reach;
  const previousImpressionsOrReach = previousImpressions || previousReach;

  const aiCostUsd = await clientCostBetween(clientId, range.start, range.end);
  const previousCost = await clientCostBetween(clientId, range.previousStart, range.start);
  const feeSet = typeof client.monthlyFee === "number";
  const monthlyFee = feeSet ? client.monthlyFee : 0;
  const marginUsd = monthlyFee - aiCostUsd;

  const trend = Array.from({ length: range.daysInMonth }, (_, index) => {
    const day = `${month}-${String(index + 1).padStart(2, "0")}`;
    const dayDrafts = drafts.filter(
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
    const platformDrafts = drafts.filter((draft) => draft.platform === platform);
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
  const pillarEngagement = new Map<string, number>();
  for (const draft of drafts) {
    const topic = topicById.get(topicIdOf(draft.topicId));
    const key = topic?.pillarKey || "unassigned";
    pillarCounts.set(key, (pillarCounts.get(key) ?? 0) + 1);
    const metrics = metricsByDraft.get(String(draft._id));
    pillarEngagement.set(key, (pillarEngagement.get(key) ?? 0) + (metrics ? engagementOf(metrics) : 0));
  }
  const pillarDistribution = [...pillarCounts.entries()]
    .map(([key, count]) => ({
      key,
      name: pillarName.get(key) ?? (key === "unassigned" ? "Unassigned" : key),
      count,
      percent: drafts.length ? Math.round((count / drafts.length) * 100) : 0,
      engagement: pillarEngagement.get(key) ?? 0,
    }))
    .sort((a, b) => b.count - a.count || b.engagement - a.engagement);

  const topicRows = new Map<
    string,
    { title: string; pillarName: string; engagement: number; reach: number; impressions: number; recorded: boolean }
  >();
  for (const draft of drafts) {
    const topic = topicById.get(topicIdOf(draft.topicId));
    const title = topic?.title || draft.title || "Untitled";
    const metrics = metricsByDraft.get(String(draft._id));
    const current = topicRows.get(title) ?? {
      title,
      pillarName: topic?.pillarKey ? (pillarName.get(topic.pillarKey) ?? topic.pillarKey) : "Unassigned",
      engagement: 0,
      reach: 0,
      impressions: 0,
      recorded: false,
    };
    if (metrics) {
      current.engagement += engagementOf(metrics);
      current.reach += reachOf(metrics);
      current.impressions += metrics.impressions ?? 0;
      current.recorded = true;
    }
    topicRows.set(title, current);
  }
  const topTopicsByEngagement = [...topicRows.values()]
    .map((topic) => ({
      title: topic.title,
      pillarName: topic.pillarName,
      engagement: topic.engagement,
      reach: topic.reach,
      engagementRate: rateOf(topic.engagement, topic.impressions),
      recorded: topic.recorded,
    }))
    .sort((a, b) => b.engagement - a.engagement || a.title.localeCompare(b.title));

  const topicCounts = new Map<string, number>();
  for (const draft of drafts) {
    const topic = topicById.get(topicIdOf(draft.topicId));
    const title = topic?.title || "Untitled";
    topicCounts.set(title, (topicCounts.get(title) ?? 0) + 1);
  }

  const sourceMap = new Map<string, { title: string; url: string; publisher: string }>();
  const publisherCounts = new Map<string, Set<string>>();
  function addSource(publisher: string, url: string, title: string) {
    const key = publisher || "Unknown source";
    if (url) sourceMap.set(url, { title: title || url, url, publisher: key });
    const urls = publisherCounts.get(key) ?? new Set<string>();
    urls.add(url || title);
    publisherCounts.set(key, urls);
  }
  for (const draft of drafts) {
    for (const source of draft.sourceReferences ?? []) {
      if (source.url || source.publisher) addSource(source.publisher ?? "", source.url ?? "", source.title ?? source.url ?? "");
    }
    const topic = topicById.get(topicIdOf(draft.topicId));
    for (const sourceId of topic?.sourceIds ?? []) {
      const source = citedById.get(String(sourceId));
      if (source) addSource(source.publisher, source.url, source.title);
    }
  }
  const sourceUsage = [...publisherCounts.entries()]
    .map(([publisher, urls]) => ({ publisher, itemsRetrieved: urls.size }))
    .sort((a, b) => b.itemsRetrieved - a.itemsRetrieved || a.publisher.localeCompare(b.publisher));

  const previousLabel = shortMonth(range.previousMonth, timeZone);
  const recordedPosts = drafts.filter((draft) => metricsByDraft.has(String(draft._id))).length;
  const topPillar = [...pillarDistribution].sort((a, b) => b.engagement - a.engagement)[0];
  const facebook = platforms.find((item) => item.platform === "facebook");
  const linkedin = platforms.find((item) => item.platform === "linkedin");

  const summary =
    drafts.length === 0
      ? `In ${monthLabel(month, timeZone)}, ${appName} has no published posts yet.`
      : `In ${monthLabel(month, timeZone)}, ${appName} published ${drafts.length} ${drafts.length === 1 ? "post" : "posts"}${
          recordedPosts
            ? `, with ${engagement.toLocaleString("en-US")} recorded engagements and ${impressionsOrReach.toLocaleString("en-US")} recorded impressions`
            : ". Engagement metrics have not been recorded yet"
        }. AI cost for the month is $${aiCostUsd.toFixed(2)}.`;

  const takeaways: string[] = [];
  takeaways.push(
    `${drafts.length} ${drafts.length === 1 ? "post" : "posts"} published${
      changePct(drafts.length, previousDrafts.length) == null ? "" : ` (${changePct(drafts.length, previousDrafts.length)! > 0 ? "+" : ""}${changePct(drafts.length, previousDrafts.length)}% vs ${previousLabel})`
    }`,
  );
  takeaways.push(
    recordedPosts
      ? `${impressionsOrReach.toLocaleString("en-US")} impressions recorded${
          changePct(impressionsOrReach, previousImpressionsOrReach) == null
            ? ""
            : ` (${changePct(impressionsOrReach, previousImpressionsOrReach)! > 0 ? "+" : ""}${changePct(impressionsOrReach, previousImpressionsOrReach)}% vs ${previousLabel})`
        }`
      : "No engagement metrics recorded yet",
  );
  takeaways.push(
    recordedPosts
      ? `${engagement.toLocaleString("en-US")} engagements recorded${
          changePct(engagement, previousEngagement) == null ? "" : ` (${changePct(engagement, previousEngagement)! > 0 ? "+" : ""}${changePct(engagement, previousEngagement)}% vs ${previousLabel})`
        }`
      : "Record metrics after publication to complete this report",
  );
  takeaways.push(
    `AI cost $${aiCostUsd.toFixed(2)}${
      changePct(aiCostUsd, previousCost) == null ? "" : ` (${changePct(aiCostUsd, previousCost)! > 0 ? "+" : ""}${changePct(aiCostUsd, previousCost)}% vs ${previousLabel})`
    }`,
  );
  if (topPillar && topPillar.engagement > 0) takeaways.push(`Highest pillar: ${topPillar.name}`);
  takeaways.push(feeSet ? `Margin $${marginUsd.toFixed(2)} after AI cost` : "Monthly fee is not set, so margin is unavailable");

  const nextMonthFocus: string[] = [];
  if (client.postingSlots?.length) {
    nextMonthFocus.push(`${client.postingSlots.length} posting ${client.postingSlots.length === 1 ? "slot" : "slots"} configured each week`);
  }
  if (topPillar && topPillar.engagement > 0) nextMonthFocus.push(`Highest recorded engagement this month: ${topPillar.name}`);
  if (facebook && linkedin && facebook.posts + linkedin.posts > 0) {
    if (facebook.engagementRate && linkedin.engagementRate) {
      nextMonthFocus.push(
        facebook.engagementRate === linkedin.engagementRate
          ? "Facebook and LinkedIn engagement rates are currently even"
          : `${facebook.engagementRate > linkedin.engagementRate ? "Facebook" : "LinkedIn"} has the higher recorded engagement rate`,
      );
    } else {
      nextMonthFocus.push(
        `Published this month: ${facebook.posts} Facebook, ${linkedin.posts} LinkedIn`,
      );
    }
  }
  if (nextMonthTopics.length) {
    nextMonthFocus.push(`${nextMonthTopics.length} ${nextMonthTopics.length === 1 ? "topic" : "topics"} already queued for ${monthLabel(range.nextMonth, timeZone)}`);
  }
  if (nextMonthFocus.length === 0) nextMonthFocus.push("No next-month plan is recorded yet.");

  return {
    clientName: appName,
    month,
    monthLabel: monthLabel(month, timeZone),
    previousMonthLabel: previousLabel,
    posts: drafts.map((draft) => ({
      id: String(draft._id),
      platform: draft.platform,
      publishedAt: draft.publishedAt,
      status: draft.status,
      excerpt: draft.fullContent.slice(0, 180),
      title: topicById.get(topicIdOf(draft.topicId))?.title || draft.title || "Untitled",
    })),
    metrics: { reactions, comments, shares, impressions },
    topTopics: [...topicCounts.entries()]
      .map(([title, count]) => ({ title, count }))
      .sort((a, b) => b.count - a.count),
    sources: [...sourceMap.values()],
    aiCostUsd,
    monthlyFee,
    marginUsd,
    feeSet,
    topicCount: topics.length,
    stats: {
      postsPublished: drafts.length,
      postsChangePct: changePct(drafts.length, previousDrafts.length),
      impressions: impressionsOrReach,
      impressionsChangePct: changePct(impressionsOrReach, previousImpressionsOrReach),
      engagement,
      engagementChangePct: changePct(engagement, previousEngagement),
      aiCostUsd,
      aiCostChangePct: changePct(aiCostUsd, previousCost),
      marginUsd: feeSet ? marginUsd : null,
      recordedPosts,
    },
    trend,
    platforms,
    pillarDistribution,
    topTopicsByEngagement,
    sourceUsage,
    summary,
    takeaways,
    nextMonthFocus,
  };
}
