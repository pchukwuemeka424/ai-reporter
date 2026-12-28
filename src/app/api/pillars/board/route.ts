import { addDays } from "date-fns";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { z } from "zod";
import { deskPillarKeysForClient, HIDDEN_TOPIC_STATUSES, RETIRED_PILLAR_KEYS } from "@/config/defaults";
import { isCveHeadline } from "@/lib/topics/scoring";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { UserError } from "@/lib/errors";
import { Client } from "@/models/Client";
import { ContentDraft } from "@/models/ContentDraft";
import { ContentPillar } from "@/models/ContentPillar";
import { Publication } from "@/models/Publication";
import { Topic } from "@/models/Topic";

type TopicDisplayStatus = "published" | "approved" | "pending" | "drafted" | "selected" | "discovered";

function zonedDay(value: Date, timeZone: string) {
  return formatInTimeZone(value, timeZone, "yyyy-MM-dd");
}

function dayStart(day: string, timeZone: string) {
  return fromZonedTime(`${day}T00:00:00`, timeZone);
}

function monthBounds(month: string, timeZone: string) {
  const start = dayStart(`${month}-01`, timeZone);
  const [year, monthNumber] = month.split("-").map(Number);
  const next = monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, "0")}`;
  const previous = monthNumber === 1 ? `${year - 1}-12` : `${year}-${String(monthNumber - 1).padStart(2, "0")}`;
  return { start, end: dayStart(`${next}-01`, timeZone), previousStart: dayStart(`${previous}-01`, timeZone) };
}

function changePct(current: number, previous: number) {
  if (previous === 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

function displayStatus(topicStatus: string, draftStatuses: string[]): TopicDisplayStatus {
  if (
    topicStatus === "published" ||
    draftStatuses.some((status) => status === "published" || status === "manually_published")
  ) {
    return "published";
  }
  if (draftStatuses.some((status) => status === "pending_approval" || status === "pending_review")) return "pending";
  if (draftStatuses.includes("approved")) return "approved";
  if (topicStatus === "drafted" || draftStatuses.length) return "drafted";
  if (topicStatus === "selected" || topicStatus === "researched") return "selected";
  return "discovered";
}

export async function GET(request: Request) {
  return withClient(request, async (client) => {
    const clientId = String(client._id);
    const timeZone = client.timezone || "Europe/London";
    const today = zonedDay(new Date(), timeZone);
    const month = today.slice(0, 7);
    const range = monthBounds(month, timeZone);
    const todayStart = dayStart(today, timeZone);
    const weekEnd = addDays(todayStart, 7);
    const pillarKeys = deskPillarKeysForClient(client.pillarKeys);
    const pillarFilter = { key: { $in: pillarKeys } };

    const activeTopic = {
      clientId,
      status: { $nin: HIDDEN_TOPIC_STATUSES },
      pillarKey: { $nin: RETIRED_PILLAR_KEYS },
    };
    const [pillars, recentRaw, topicCounts, totalTopics, monthTopics, lastMonthTopics, publishedTopics, publishedThisMonth, publishedLastMonth, scheduledResearch, publications, pendingReview] =
      await Promise.all([
        ContentPillar.find(pillarFilter).lean(),
        Topic.find(activeTopic).sort({ createdAt: -1 }).limit(40).lean(),
        Topic.aggregate<{ _id: string; count: number }>([
          { $match: { clientId: client._id, status: { $nin: HIDDEN_TOPIC_STATUSES }, pillarKey: { $nin: RETIRED_PILLAR_KEYS } } },
          { $group: { _id: "$pillarKey", count: { $sum: 1 } } },
        ]),
        Topic.countDocuments(activeTopic),
        Topic.countDocuments({ ...activeTopic, researchDate: { $gte: range.start, $lt: range.end } }),
        Topic.countDocuments({ ...activeTopic, researchDate: { $gte: range.previousStart, $lt: range.start } }),
        Topic.countDocuments({ clientId, $or: [{ status: "published" }, { lastPublishedAt: { $ne: null } }] }),
        Topic.countDocuments({ clientId, status: "published", lastPublishedAt: { $gte: range.start, $lt: range.end } }),
        Topic.countDocuments({ clientId, status: "published", lastPublishedAt: { $gte: range.previousStart, $lt: range.start } }),
        Topic.find({
          ...activeTopic,
          status: { $nin: [...HIDDEN_TOPIC_STATUSES, "published"] },
          researchDate: { $gte: todayStart, $lt: weekEnd },
        })
          .select("_id")
          .lean(),
        Publication.find({ clientId, scheduledFor: { $gte: todayStart, $lt: weekEnd } })
          .select("draftId scheduledFor status")
          .lean(),
        ContentDraft.countDocuments({ clientId, status: "pending_approval" }),
      ]);
    const recent = recentRaw.filter((topic) => !isCveHeadline(topic.title, topic.description || ""));
    const drafts = recent.length
      ? await ContentDraft.find({ clientId, topicId: { $in: recent.map((topic) => topic._id) } }).select("topicId status").lean()
      : [];
    const monthDistribution = await Topic.aggregate<{ _id: string; count: number }>([
      {
        $match: {
          clientId: client._id,
          status: { $nin: HIDDEN_TOPIC_STATUSES },
          pillarKey: { $nin: RETIRED_PILLAR_KEYS },
          researchDate: { $gte: range.start, $lt: range.end },
        },
      },
      { $group: { _id: "$pillarKey", count: { $sum: 1 } } },
    ]);

    const order = pillarKeys;
    pillars.sort((a, b) => {
      const left = order.indexOf(a.key);
      const right = order.indexOf(b.key);
      return (left === -1 ? 999 : left) - (right === -1 ? 999 : right) || a.name.localeCompare(b.name);
    });

    const draftsByTopic = new Map<string, string[]>();
    for (const draft of drafts) {
      const key = String(draft.topicId);
      const list = draftsByTopic.get(key) ?? [];
      list.push(draft.status);
      draftsByTopic.set(key, list);
    }

    const publicationDraftIds = publications.map((item) => item.draftId);
    const publicationDrafts = publicationDraftIds.length
      ? await ContentDraft.find({ _id: { $in: publicationDraftIds } }).select("topicId").lean()
      : [];
    const scheduledTopicIds = new Set([
      ...publicationDrafts.map((draft) => String(draft.topicId)),
      ...scheduledResearch.map((topic) => String(topic._id)),
    ]);

    const topicCountByPillar = new Map(topicCounts.map((row) => [row._id, row.count]));
    const monthCountByPillar = new Map(monthDistribution.map((row) => [row._id, row.count]));
    const distributionTotal = monthTopics;
    const distribution = pillars
      .filter((pillar) => pillar.enabled)
      .map((pillar) => {
        const count = monthCountByPillar.get(pillar.key) ?? 0;
        return {
          key: pillar.key,
          name: pillar.name,
          count,
          percent: distributionTotal ? Math.round((count / distributionTotal) * 100) : 0,
        };
      });

    const pillarName = new Map(pillars.map((pillar) => [pillar.key, pillar.name]));
    const mappedTopics = recent.map((topic) => ({
      id: String(topic._id),
      title: topic.title,
      description: topic.description,
      pillarKey: topic.pillarKey,
      pillarName: pillarName.get(topic.pillarKey) ?? topic.pillarKey,
      status: displayStatus(topic.status, draftsByTopic.get(String(topic._id)) ?? []),
      topicStatus: topic.status,
      researchDate: topic.researchDate,
      createdAt: topic.createdAt,
    }));

    return jsonOk({
      stats: {
        contentPillars: pillars.filter((pillar) => pillar.enabled).length,
        totalTopics,
        topicsChangePct: changePct(monthTopics, lastMonthTopics),
        topicsThisMonth: monthTopics,
        scheduledTopics: scheduledTopicIds.size,
        publishedTopics,
        publishedChangePct: changePct(publishedThisMonth, publishedLastMonth),
        pendingReview,
      },
      pillars: pillars.map((pillar) => ({
        key: pillar.key,
        name: pillar.name,
        description: pillar.description,
        enabled: pillar.enabled,
        topics: pillar.topics ?? [],
        topicCount: topicCountByPillar.get(pillar.key) ?? 0,
      })),
      recentTopics: mappedTopics.slice(0, 8),
      topics: mappedTopics,
      distribution,
      distributionTotal,
    });
  });
}

export async function PATCH(request: Request) {
  return withClient(
    request,
    async (client) => {
      const body = z.object({ order: z.array(z.string().trim().min(2)).min(1).max(20) }).parse(await request.json());
      const pillars = await ContentPillar.find({ key: { $in: body.order } }).select("key").lean();
      const allowed = new Set(pillars.map((pillar) => pillar.key));
      const order = body.order.filter((key) => allowed.has(key));
      if (!order.length) throw new UserError("Choose at least one content pillar.");
      await Client.findByIdAndUpdate(client._id, { $set: { pillarKeys: order } });
      return jsonOk({ order });
    },
    { mutate: true },
  );
}
