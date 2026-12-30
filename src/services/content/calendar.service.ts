import { formatInTimeZone } from "date-fns-tz";
import { deskPillarKeysForClient } from "@/config/defaults";
import { displayStatus, isCalendarDate, postPlatforms, shiftDate } from "@/lib/content/post-state";
import { connectDatabase } from "@/lib/database/connection";
import { UserError } from "@/lib/errors";
import { ContentDraft } from "@/models/ContentDraft";
import { ContentPillar } from "@/models/ContentPillar";
import { Publication } from "@/models/Publication";
import { ScheduledJob } from "@/models/ScheduledJob";
import { Topic } from "@/models/Topic";

const FIELDS = "topicId title fullContent platform platforms status scheduledDate generationStatus approvalStatus approvalSource publishingStatus error";

function monthAfter(month: string, offset: number) {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1 + offset, 1)).toISOString().slice(0, 7);
}

function inMonth(month: string) {
  return { $gte: `${month}-01`, $lt: `${monthAfter(month, 1)}-01` };
}

interface CalendarDraft {
  _id: unknown;
  topicId: unknown;
  title?: string;
  fullContent: string;
  platform?: string;
  platforms?: string[];
  status: string;
  scheduledDate: string;
  generationStatus?: string;
  approvalStatus?: string;
  approvalSource?: string;
  publishingStatus?: string;
  error?: string;
}

/** The calendar is built only from saved posts. `to` is exclusive. */
export async function loadCalendar(
  client: { _id: unknown; timezone?: string | null; pillarKeys?: string[] | null },
  range: { month?: string | null; from?: string | null; to?: string | null } = {},
) {
  await connectDatabase();
  const clientId = String(client._id);
  const timeZone = client.timezone || "Europe/London";
  const today = formatInTimeZone(new Date(), timeZone, "yyyy-MM-dd");
  const month = range.month || today.slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month) || !isCalendarDate(`${month}-01`)) throw new UserError("Use a month like 2026-12");
  const from = range.from || `${month}-01`;
  const to = range.to || `${monthAfter(month, 1)}-01`;
  if (!isCalendarDate(from) || !isCalendarDate(to) || to < from || to > shiftDate(from, 100)) {
    throw new UserError("Choose a valid date range");
  }

  const published = { clientId, status: { $in: ["published", "manually_published"] } };
  const pillarKeys = deskPillarKeysForClient(client.pillarKeys ?? undefined);
  const [drafts, upcomingDrafts, postsThisMonth, publishedThisMonth, publishedLastMonth, pendingApproval, allPillars, allPosts, jobs] =
    await Promise.all([
      ContentDraft.find({ clientId, scheduledDate: { $gte: from, $lt: to } }).sort({ scheduledDate: 1 }).select(FIELDS).lean<CalendarDraft[]>(),
      ContentDraft.find({ clientId, scheduledDate: { $gte: today }, status: { $nin: ["published", "manually_published", "rejected"] } })
        .sort({ scheduledDate: 1 })
        .limit(5)
        .select(FIELDS)
        .lean<CalendarDraft[]>(),
      ContentDraft.countDocuments({ clientId, scheduledDate: inMonth(month) }),
      ContentDraft.countDocuments({ ...published, scheduledDate: inMonth(month) }),
      ContentDraft.countDocuments({ ...published, scheduledDate: inMonth(monthAfter(month, -1)) }),
      ContentDraft.countDocuments({ clientId, status: "pending_approval" }),
      ContentPillar.find().select("key name enabled").lean(),
      ContentDraft.find({ clientId }).select("topicId").lean(),
      ScheduledJob.find({
        clientId,
        jobKey: { $regex: `^daily-${clientId}-\\d{4}-\\d{2}-\\d{2}$` },
        executionDate: { $gte: shiftDate(today, -7) },
        status: { $in: ["queued", "running", "failed", "dead_letter"] },
      })
        .sort({ executionDate: 1 })
        .limit(20)
        .select("executionDate status error manualRetries")
        .lean(),
    ]);

  const [topics, publications, filled] = await Promise.all([
    Topic.find({ clientId, _id: { $in: allPosts.map((post) => post.topicId) } }).select("title pillarKey").lean(),
    Publication.find({ clientId, draftId: { $in: drafts.map((draft) => draft._id) }, status: { $ne: "cancelled" } })
      .select("draftId platform scheduledFor status error")
      .lean(),
    jobs.length
      ? ContentDraft.find({ clientId, scheduledDate: { $in: jobs.map((job) => job.executionDate) } }).select("scheduledDate").lean()
      : [],
  ]);
  const topicById = new Map(topics.map((topic) => [String(topic._id), topic]));
  const pillarName = new Map(allPillars.map((pillar) => [pillar.key, pillar.name]));

  const toEvent = (draft: CalendarDraft) => {
    const topic = topicById.get(String(draft.topicId));
    const pillarKey: string = topic?.pillarKey ?? "";
    return {
      id: String(draft._id),
      topicId: String(draft.topicId),
      date: draft.scheduledDate,
      title: draft.title || topic?.title || draft.fullContent.slice(0, 80),
      excerpt: draft.fullContent.slice(0, 220),
      pillarKey,
      pillarName: pillarKey ? (pillarName.get(pillarKey) ?? pillarKey) : "Unassigned",
      platforms: postPlatforms(draft),
      status: displayStatus(draft),
      postStatus: draft.status,
      generationStatus: draft.generationStatus ?? "completed",
      approvalSource: draft.approvalSource ?? null,
      publishingStatus: draft.publishingStatus ?? null,
      error: draft.error ?? "",
      publications: publications
        .filter((item) => String(item.draftId) === String(draft._id))
        .map((item) => ({ _id: String(item._id), platform: item.platform, scheduledFor: item.scheduledFor, status: item.status, error: item.error ?? "" })),
    };
  };

  const countByPillar = new Map<string, number>();
  for (const post of allPosts) {
    const key = topicById.get(String(post.topicId))?.pillarKey;
    if (key) countByPillar.set(key, (countByPillar.get(key) ?? 0) + 1);
  }
  const pillars = allPillars
    .filter((pillar) => pillar.enabled && pillarKeys.includes(pillar.key))
    .sort((a, b) => pillarKeys.indexOf(a.key) - pillarKeys.indexOf(b.key));
  const taken = new Set(filled.map((post) => post.scheduledDate));

  return {
    timeZone,
    today,
    stats: {
      posts: postsThisMonth,
      published: publishedThisMonth,
      publishedChangePct: publishedLastMonth === 0 ? null : Math.round(((publishedThisMonth - publishedLastMonth) / publishedLastMonth) * 100),
      pendingApproval,
      pillars: pillars.length,
    },
    pillars: pillars.map((pillar) => ({ key: pillar.key, name: pillar.name, postCount: countByPillar.get(pillar.key) ?? 0 })),
    events: drafts.map(toEvent),
    upcoming: upcomingDrafts.map(toEvent),
    /** Generation in progress or failed. These are not calendar entries. */
    generation: jobs
      .filter((job) => !taken.has(job.executionDate))
      .map((job) => ({
        id: String(job._id),
        date: job.executionDate as string,
        status: (job.status === "queued" || job.status === "running" ? "generating" : "failed") as "generating" | "failed",
        error: (job.error as string | undefined) ?? "",
        canRetry: (job.manualRetries ?? 0) < 3 && job.executionDate >= today,
      })),
  };
}
