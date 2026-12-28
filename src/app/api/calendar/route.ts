import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { CALENDAR_TOPIC_STATUS, deskPillarKeysForClient, HIDDEN_TOPIC_STATUSES, RETIRED_PILLAR_KEYS } from "@/config/defaults";
import { uniqueCalendarEvents } from "@/lib/topics/calendar";
import { isCveHeadline } from "@/lib/topics/scoring";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { ContentDraft } from "@/models/ContentDraft";
import { ContentPillar } from "@/models/ContentPillar";
import { Publication } from "@/models/Publication";
import { Topic } from "@/models/Topic";

type CalendarStatus = "published" | "pending" | "scheduled" | "planned";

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
  return { start, end: dayStart(`${next}-01`, timeZone), previous: monthNumber === 1 ? `${year - 1}-12` : `${year}-${String(monthNumber - 1).padStart(2, "0")}` };
}

function eventStatus(input: {
  topicStatus?: string;
  draftStatuses: string[];
  publicationStatuses: string[];
}): CalendarStatus {
  if (
    input.topicStatus === "published" ||
    input.draftStatuses.some((status) => status === "published" || status === "manually_published") ||
    input.publicationStatuses.some((status) => status === "published")
  ) {
    return "published";
  }
  if (input.draftStatuses.includes("pending_approval")) return "pending";
  if (input.publicationStatuses.includes("scheduled") || input.draftStatuses.includes("approved")) return "scheduled";
  return "planned";
}

export async function GET(request: Request) {
  return withClient(request, async (client) => {
    const timeZone = client.timezone || "Europe/London";
    const url = new URL(request.url);
    const today = zonedDay(new Date(), timeZone);
    const month = url.searchParams.get("month") || today.slice(0, 7);
    const fromDay = url.searchParams.get("from") || `${month}-01`;
    const toDay = url.searchParams.get("to") || today;
    const from = dayStart(fromDay, timeZone);
    const to = dayStart(toDay, timeZone);
    const monthRange = monthBounds(month, timeZone);
    const previousRange = monthBounds(monthRange.previous, timeZone);
    const clientId = String(client._id);
    const pillarKeys = deskPillarKeysForClient(client.pillarKeys);
    const pillarFilter = { key: { $in: pillarKeys } };

    const [publications, waiting, pendingApproval, pillars, topicsInRange, publishedThisMonth, publishedLastMonth] = await Promise.all([
      Publication.find({ clientId: client._id, scheduledFor: { $gte: from, $lt: to } })
        .sort({ scheduledFor: 1 })
        .limit(400)
        .lean(),
      ContentDraft.find({
        clientId: client._id,
        status: { $in: ["approved", "pending_approval"] },
      })
        .sort({ createdAt: -1 })
        .limit(40)
        .select("platform status fullContent createdAt")
        .lean(),
      ContentDraft.countDocuments({ clientId: client._id, status: "pending_approval" }),
      ContentPillar.find({ enabled: true, ...pillarFilter }).lean(),
      Topic.find({
        clientId,
        researchDate: { $gte: from, $lt: to },
        ...CALENDAR_TOPIC_STATUS,
        pillarKey: { $nin: RETIRED_PILLAR_KEYS },
      })
        .select("title pillarKey status researchDate lastPublishedAt")
        .lean(),
      Publication.countDocuments({
        clientId: client._id,
        status: "published",
        scheduledFor: { $gte: monthRange.start, $lt: monthRange.end },
      }),
      Publication.countDocuments({
        clientId: client._id,
        status: "published",
        scheduledFor: { $gte: previousRange.start, $lt: previousRange.end },
      }),
    ]);

    const publicationDraftIds = publications.map((item) => item.draftId);
    const drafts = await ContentDraft.find({
      clientId: client._id,
      $or: [
        { _id: { $in: publicationDraftIds } },
        { researchDate: { $gte: from, $lt: to } },
        { createdAt: { $gte: from, $lt: to } },
      ],
    })
      .select("topicId platform status researchDate createdAt publishedAt")
      .lean();

    const topicIds = [
      ...new Set([
        ...topicsInRange.map((topic) => String(topic._id)),
        ...drafts.map((draft) => String(draft.topicId)),
      ]),
    ];
    const topics = await Topic.find({ clientId, _id: { $in: topicIds } })
      .select("title pillarKey status researchDate lastPublishedAt metadata")
      .lean();
    const deskTopics = topics.filter(
      (topic) =>
        topic.status !== "archived" &&
        (topic.status !== "suggested" || Boolean(topic.metadata?.scheduledOnCalendar)) &&
        !RETIRED_PILLAR_KEYS.includes(topic.pillarKey) &&
        !isCveHeadline(topic.title),
    );
    const topicById = new Map(deskTopics.map((topic) => [String(topic._id), topic]));
    const draftsById = new Map(drafts.map((draft) => [String(draft._id), draft]));
    const pillarOrder = pillarKeys;
    pillars.sort((a, b) => pillarOrder.indexOf(a.key) - pillarOrder.indexOf(b.key));
    const pillarName = new Map(pillars.map((pillar) => [pillar.key, pillar.name]));

    const grouped = new Map<
      string,
      {
        topicId: string;
        date: string;
        title: string;
        pillarKey: string;
        draftStatuses: string[];
        publicationStatuses: string[];
        platforms: Set<string>;
        publications: Array<{ _id: string; platform: string; scheduledFor: string; status: string }>;
      }
    >();

    function ensure(topicId: string, date: string, title: string, pillarKey: string) {
      const current = grouped.get(topicId);
      if (!current) {
        grouped.set(topicId, {
          topicId,
          date,
          title,
          pillarKey,
          draftStatuses: [],
          publicationStatuses: [],
          platforms: new Set<string>(),
          publications: [],
        });
        return grouped.get(topicId)!;
      }
      if (date < current.date) current.date = date;
      return current;
    }

    for (const topic of topicsInRange) {
      if (!topicById.has(String(topic._id))) continue;
      ensure(String(topic._id), zonedDay(topic.researchDate, timeZone), topic.title, topic.pillarKey);
    }

    for (const draft of drafts) {
      const topic = topicById.get(String(draft.topicId));
      if (!topic) continue;
      const date = zonedDay(draft.researchDate || draft.createdAt, timeZone);
      const entry = ensure(String(topic._id), date, topic.title, topic.pillarKey);
      entry.draftStatuses.push(draft.status);
      entry.platforms.add(draft.platform);
    }

    for (const publication of publications) {
      const draft = draftsById.get(String(publication.draftId));
      const topic = draft ? topicById.get(String(draft.topicId)) : undefined;
      if (!topic) continue;
      const entry = ensure(String(topic._id), zonedDay(publication.scheduledFor, timeZone), topic.title, topic.pillarKey);
      entry.publicationStatuses.push(publication.status);
      entry.platforms.add(publication.platform);
      entry.publications.push({
        _id: String(publication._id),
        platform: publication.platform,
        scheduledFor: publication.scheduledFor.toISOString(),
        status: publication.status,
      });
    }

    const events = uniqueCalendarEvents(
      [...grouped.values()].map((entry) => ({
        id: entry.topicId,
        topicId: entry.topicId,
        date: entry.date,
        title: entry.title,
        pillarKey: entry.pillarKey,
        pillarName: pillarName.get(entry.pillarKey) ?? entry.pillarKey,
        platforms: [...entry.platforms],
        status: eventStatus({
          topicStatus: topicById.get(entry.topicId)?.status,
          draftStatuses: entry.draftStatuses,
          publicationStatuses: entry.publicationStatuses,
        }),
        publications: entry.publications,
      })),
    );

    const monthEvents = events.filter((event) => event.date.startsWith(month));
    const upcomingSource = await Topic.find({
      clientId,
      ...CALENDAR_TOPIC_STATUS,
      status: { $ne: "published" },
      pillarKey: { $nin: RETIRED_PILLAR_KEYS },
      researchDate: { $gte: dayStart(today, timeZone) },
    })
      .sort({ researchDate: 1 })
      .limit(8)
      .select("title pillarKey researchDate")
      .lean();
    const upcomingFromEvents = events
      .filter((event) => event.date >= today && event.status !== "published")
      .map((event) => ({
        id: event.topicId,
        date: event.date,
        title: event.title,
        pillarKey: event.pillarKey,
        pillarName: event.pillarName,
      }));
    const upcomingIds = new Set(upcomingFromEvents.map((item) => item.id));
    const upcoming = uniqueCalendarEvents([
      ...upcomingFromEvents,
      ...upcomingSource
        .filter((topic) => !upcomingIds.has(String(topic._id)) && !isCveHeadline(topic.title))
        .map((topic) => ({
          id: String(topic._id),
          date: zonedDay(topic.researchDate, timeZone),
          title: topic.title,
          pillarKey: topic.pillarKey,
          pillarName: pillarName.get(topic.pillarKey) ?? topic.pillarKey,
        })),
    ]).slice(0, 5);

    const topicCounts = await Topic.aggregate<{ _id: string; count: number }>([
      { $match: { clientId: client._id, status: { $nin: HIDDEN_TOPIC_STATUSES } } },
      { $group: { _id: "$pillarKey", count: { $sum: 1 } } },
    ]);
    const countByPillar = new Map(topicCounts.map((row) => [row._id, row.count]));
    const publishedChangePct =
      publishedLastMonth === 0 ? null : Math.round(((publishedThisMonth - publishedLastMonth) / publishedLastMonth) * 100);

    return jsonOk({
      items: publications.map((item) => ({
        ...item,
        draft: draftsById.get(String(item.draftId)) ?? null,
      })),
      waiting,
      timeZone,
      stats: {
        scheduledTopics: monthEvents.length,
        published: publishedThisMonth,
        publishedChangePct,
        pendingApproval,
        pillars: pillars.length,
      },
      pillars: pillars.map((pillar) => ({
        key: pillar.key,
        name: pillar.name,
        topicCount: countByPillar.get(pillar.key) ?? 0,
      })),
      events,
      upcoming,
    });
  });
}
