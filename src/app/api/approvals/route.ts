import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { RETIRED_PILLAR_KEYS } from "@/config/defaults";
import { postPlatforms } from "@/lib/content/post-state";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { ContentDraft } from "@/models/ContentDraft";
import { ContentPillar } from "@/models/ContentPillar";
import { Topic } from "@/models/Topic";

function monthBounds(timeZone: string) {
  const today = formatInTimeZone(new Date(), timeZone, "yyyy-MM-dd");
  const month = today.slice(0, 7);
  const start = fromZonedTime(`${month}-01T00:00:00`, timeZone);
  const [year, monthNumber] = month.split("-").map(Number);
  const next = monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, "0")}`;
  const previous = monthNumber === 1 ? `${year - 1}-12` : `${year}-${String(monthNumber - 1).padStart(2, "0")}`;
  return {
    start,
    end: fromZonedTime(`${next}-01T00:00:00`, timeZone),
    previousStart: fromZonedTime(`${previous}-01T00:00:00`, timeZone),
  };
}

function changePct(current: number, previous: number) {
  if (previous === 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

interface GroupedDraft {
  id: string;
  platforms: string[];
  scheduledDate?: string;
  approvalStatus?: string;
  approvalSource?: string;
  approvedAt?: Date;
  publishingStatus?: string;
  error?: string;
  previous?: { revisionNumber: number; fullContent: string };
  status: string;
  fullContent: string;
  hashtags: string[];
  qualityScores?: {
    factualAccuracy?: number;
    depth?: number;
    timeliness?: number;
    engagement?: number;
    originality?: number;
    clarity?: number;
    sourceQuality?: number;
    total?: number;
  };
  scoreOutdated?: boolean;
  sourceReferences: Array<{ title: string; url: string; publisher: string }>;
  factCheckPassed: boolean;
  safetyPassed: boolean;
  editorialNotes?: string;
  revisionNumber: number;
  createdAt?: Date;
  updatedAt?: Date;
}

interface GroupedTopic {
  topicId: string;
  title: string;
  pillarKey: string;
  pillarName: string;
  updatedAt: Date;
  drafts: GroupedDraft[];
}

export async function GET(request: Request) {
  return withClient(request, async (client) => {
    const clientId = String(client._id);
    const range = monthBounds(client.timezone || "Europe/London");
    const [drafts, pillars, pendingReview, approved, approvedThisMonth, approvedLastMonth, inRevision, rejectedThisMonth, publishedManual] =
      await Promise.all([
        ContentDraft.find({ clientId }).sort({ scheduledDate: -1, createdAt: -1 }).lean(),
        ContentPillar.find().lean(),
        ContentDraft.countDocuments({ clientId, status: "pending_approval" }),
        ContentDraft.countDocuments({ clientId, status: "approved" }),
        ContentDraft.countDocuments({ clientId, status: "approved", approvedAt: { $gte: range.start, $lt: range.end } }),
        ContentDraft.countDocuments({ clientId, status: "approved", approvedAt: { $gte: range.previousStart, $lt: range.start } }),
        ContentDraft.countDocuments({ clientId, status: { $in: ["revision_requested", "regenerating"] } }),
        ContentDraft.countDocuments({ clientId, status: "rejected", updatedAt: { $gte: range.start, $lt: range.end } }),
        ContentDraft.countDocuments({ clientId, status: { $in: ["published", "manually_published"] } }),
      ]);

    const topicIds = [...new Set(drafts.map((draft) => String(draft.topicId)))];
    const topics = topicIds.length ? await Topic.find({ clientId, _id: { $in: topicIds } }).lean() : [];
    const topicById = new Map(topics.map((topic) => [String(topic._id), topic]));
    const pillarName = new Map(pillars.map((pillar) => [pillar.key, pillar.name]));

    const items: GroupedTopic[] = [];
    for (const draft of drafts) {
      const topic = topicById.get(String(draft.topicId));
      if (topic && (topic.status === "archived" || RETIRED_PILLAR_KEYS.includes(topic.pillarKey))) continue;
      const previous = draft.revisions?.at(-1);
      const current: GroupedTopic = {
        // Each post is its own entry.
        topicId: String(draft._id),
        title: draft.title || topic?.title || "Untitled post",
        pillarKey: topic?.pillarKey ?? "",
        pillarName: topic?.pillarKey ? (pillarName.get(topic.pillarKey) ?? topic.pillarKey) : "Unassigned",
        updatedAt: draft.updatedAt ?? draft.createdAt ?? new Date(0),
        drafts: [],
      };
      current.drafts.push({
        id: String(draft._id),
        platforms: postPlatforms(draft),
        scheduledDate: draft.scheduledDate,
        approvalStatus: draft.approvalStatus,
        approvalSource: draft.approvalSource,
        approvedAt: draft.approvedAt,
        publishingStatus: draft.publishingStatus,
        error: draft.error,
        previous: previous ? { revisionNumber: previous.revisionNumber ?? 1, fullContent: previous.fullContent ?? "" } : undefined,
        status: draft.status,
        fullContent: draft.fullContent,
        hashtags: draft.hashtags ?? [],
        qualityScores: draft.qualityScores,
        scoreOutdated: Boolean(draft.scoring?.outdated),
        sourceReferences: (draft.sourceReferences ?? []).map((source: { title?: string; url?: string; publisher?: string }) => ({
          title: source.title ?? "",
          url: source.url ?? "",
          publisher: source.publisher ?? "",
        })),
        factCheckPassed: Boolean(draft.factCheckPassed),
        safetyPassed: Boolean(draft.safetyPassed),
        editorialNotes: draft.editorialNotes,
        revisionNumber: draft.revisionNumber ?? 1,
        createdAt: draft.createdAt,
        updatedAt: draft.updatedAt,
      });
      items.push(current);
    }

    return jsonOk({
      stats: {
        pendingReview,
        approved,
        approvedChangePct: changePct(approvedThisMonth, approvedLastMonth),
        inRevision,
        rejectedThisMonth,
        publishedManual,
        allDrafts: items.length,
      },
      items,
    });
  });
}
