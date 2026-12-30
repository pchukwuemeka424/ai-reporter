import { format } from "date-fns";
import { displayStatus, postPlatforms, shiftDate } from "@/lib/content/post-state";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { HIDDEN_TOPIC_STATUSES, RETIRED_PILLAR_KEYS } from "@/config/defaults";
import { isPostEvidence } from "@/lib/topics/scoring";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { AgentRun } from "@/models/AgentRun";
import { ContentDraft } from "@/models/ContentDraft";
import { ContentPillar } from "@/models/ContentPillar";
import { ResearchSource } from "@/models/ResearchSource";
import { ScheduledJob } from "@/models/ScheduledJob";
import { Topic } from "@/models/Topic";
import { WorkflowRun } from "@/models/WorkflowRun";

const WORKFLOW_STEPS = [
  { key: "topic", label: "Desk Assignment" },
  { key: "research", label: "Research & Verification" },
  { key: "risk", label: "Analysis & Strategy" },
  { key: "content", label: "Writing & Editing" },
  { key: "review", label: "Fact-check & Safety Review" },
  { key: "telegram", label: "Telegram Delivery (Approval)" },
] as const;

const AGENT_GROUPS = [
  { key: "assignment", label: "Assignment Editor", names: ["assignment-editor"] },
  { key: "research", label: "Desk Research", names: ["desk-research"] },
  { key: "verification", label: "Verification Agent", names: ["research-verification"] },
  { key: "risk", label: "Technology Analyst", names: ["risk-analysis"] },
  { key: "strategy", label: "Editorial Standards", names: ["editorial-standards"] },
  { key: "writing", label: "Consultant Writer", names: ["professional-desk", "copy-editor"] },
  { key: "factcheck", label: "Fact-check Agent", names: ["fact-checker"] },
  { key: "safety", label: "Safety Agent", names: ["safety-compliance"] },
  { key: "editorial", label: "Editorial Agent", names: ["editorial-quality"] },
] as const;

function startOfZonedDay(date: Date, timeZone: string) {
  return fromZonedTime(`${formatInTimeZone(date, timeZone, "yyyy-MM-dd")}T00:00:00`, timeZone);
}

function workflowProgress(input: {
  status?: string;
  currentStage?: string;
  topicsToday: number;
  sourcesToday: number;
  draftsToday: number;
  pending: number;
  approvedToday: number;
}) {
  const done = [false, false, false, false, false, false];
  if (input.topicsToday > 0 || ["topic-selection", "completed"].includes(input.currentStage ?? "") || input.status === "completed") {
    done[0] = true;
  }
  if (input.sourcesToday > 0 || input.draftsToday > 0 || input.status === "completed") done[1] = true;
  if (input.draftsToday > 0 || (input.currentStage ?? "").startsWith("generate:") || input.status === "completed") {
    done[1] = true;
    done[2] = true;
  }
  if (input.draftsToday > 0 || input.status === "completed") done[3] = true;
  if (input.pending > 0 || input.approvedToday > 0 || input.status === "completed") done[4] = true;
  if (input.status === "completed") done[5] = true;

  const firstOpen = done.findIndex((value) => !value);
  return WORKFLOW_STEPS.map((step, index) => {
    let state: "done" | "current" | "pending" | "failed" = done[index] ? "done" : "pending";
    if (input.status === "failed" && index === Math.max(firstOpen, 0) && !done[index]) state = "failed";
    else if ((input.status === "running" || input.status === "queued") && index === firstOpen) state = "current";
    return { ...step, state };
  });
}

function agentState(status?: string) {
  if (status === "running" || status === "queued") return "Running";
  if (status === "failed" || status === "timeout") return "Failed";
  if (status === "completed") return "Ready";
  return "Idle";
}

export async function GET(request: Request) {
  return withClient(request, async (client) => {
    const clientId = String(client._id);
    const timeZone = client.timezone || "Europe/London";
    const now = new Date();
    const start = startOfZonedDay(now, timeZone);
    const monthStart = fromZonedTime(`${formatInTimeZone(now, timeZone, "yyyy-MM")}-01T00:00:00`, timeZone);
    const weekday = Number(formatInTimeZone(now, timeZone, "i"));
    const today = formatInTimeZone(now, timeZone, "yyyy-MM-dd");
    const weekStart = shiftDate(today, 1 - weekday);
    const weekEnd = shiftDate(weekStart, 7);
    const deskTopic = {
      clientId,
      status: { $nin: HIDDEN_TOPIC_STATUSES },
      pillarKey: { $nin: RETIRED_PILLAR_KEYS },
    };
    const retiredTopicIds = (
      await Topic.find({
        clientId,
        $or: [{ pillarKey: { $in: RETIRED_PILLAR_KEYS } }, { status: "archived" }],
      })
        .select("_id")
        .lean()
    ).map((topic) => topic._id);
    const deskDraft = retiredTopicIds.length ? { clientId, topicId: { $nin: retiredTopicIds } } : { clientId };

    const [
      latestWorkflow,
      latestJob,
      topicsToday,
      sourcesToday,
      draftsToday,
      pending,
      approved,
      approvedToday,
      topicsInQueue,
      publishedMonth,
      failed,
      todayPost,
      pendingDrafts,
      weekPosts,
      latestIntel,
      recentAgents,
      monthDrafts,
      pillars,
    ] = await Promise.all([
      WorkflowRun.findOne({ clientId }).sort({ createdAt: -1 }).lean(),
      ScheduledJob.findOne({ clientId }).sort({ updatedAt: -1 }).lean(),
      Topic.countDocuments({ ...deskTopic, createdAt: { $gte: start } }),
      ResearchSource.countDocuments({ retrievedAt: { $gte: start } }),
      ContentDraft.countDocuments({ ...deskDraft, createdAt: { $gte: start } }),
      ContentDraft.countDocuments({ ...deskDraft, status: "pending_approval" }),
      ContentDraft.countDocuments({ ...deskDraft, status: { $in: ["approved", "manually_published", "published"] } }),
      ContentDraft.countDocuments({
        ...deskDraft,
        status: { $in: ["approved", "manually_published", "published"] },
        updatedAt: { $gte: start },
      }),
      ContentDraft.countDocuments({ ...deskDraft, scheduledDate: { $gt: today }, status: { $ne: "rejected" } }),
      ContentDraft.countDocuments({
        ...deskDraft,
        status: { $in: ["published", "manually_published"] },
        $or: [{ publishedAt: { $gte: monthStart } }, { publishedAt: { $exists: false }, updatedAt: { $gte: monthStart } }],
      }),
      WorkflowRun.countDocuments({ clientId, status: "failed" }),
      ContentDraft.findOne({ ...deskDraft, scheduledDate: today }).lean(),
      ContentDraft.find({ ...deskDraft, status: "pending_approval" })
        .sort({ scheduledDate: 1 })
        .limit(4)
        .populate("topicId", "title")
        .lean(),
      ContentDraft.find({ ...deskDraft, scheduledDate: { $gte: weekStart, $lt: weekEnd } }).select("scheduledDate status approvalStatus publishingStatus").lean(),
      ResearchSource.find().sort({ retrievedAt: -1 }).limit(80).lean(),
      AgentRun.find({ clientId }).sort({ createdAt: -1 }).limit(40).lean(),
      ContentDraft.find({ ...deskDraft, createdAt: { $gte: monthStart } }).select("topicId").lean(),
      ContentPillar.find().lean(),
    ]);

    const featured =
      todayPost ??
      (await ContentDraft.findOne({ ...deskDraft, scheduledDate: { $gt: today } }).sort({ scheduledDate: 1 }).lean()) ??
      (await ContentDraft.findOne(deskDraft).sort({ scheduledDate: -1 }).lean());
    const fallbackTopic = featured ? await Topic.findOne({ _id: featured.topicId, clientId }).lean() : null;
    const pillar = fallbackTopic
      ? pillars.find((item) => item.key === fallbackTopic.pillarKey)
      : undefined;
    const deskIntel = latestIntel
      .filter((item) => isPostEvidence(item.title, item.extractedContent || ""))
      .slice(0, 6);

    const topicIds = [...new Set(monthDrafts.map((draft) => String(draft.topicId)))];
    const monthTopics = topicIds.length ? await Topic.find({ _id: { $in: topicIds } }).select("pillarKey").lean() : [];
    const pillarByTopic = new Map(monthTopics.map((topic) => [String(topic._id), topic.pillarKey]));
    const pillarCounts = new Map<string, number>();
    for (const draft of monthDrafts) {
      const key = pillarByTopic.get(String(draft.topicId));
      if (!key) continue;
      pillarCounts.set(key, (pillarCounts.get(key) ?? 0) + 1);
    }
    const monthTotal = [...pillarCounts.values()].reduce((sum, value) => sum + value, 0);

    const latestByAgent = new Map<string, string>();
    for (const run of recentAgents) {
      if (!latestByAgent.has(run.agentName)) latestByAgent.set(run.agentName, run.status);
    }

    const calendar = Array.from({ length: 7 }, (_, index) => {
      const key = shiftDate(weekStart, index);
      const day = new Date(`${key}T12:00:00`);
      const post = weekPosts.find((item) => item.scheduledDate === key);
      const status = post ? displayStatus(post) : null;
      return {
        date: key,
        weekday: format(day, "EEE"),
        day: format(day, "d"),
        month: format(day, "MMM"),
        isToday: key === today,
        published: status === "published",
        scheduled: Boolean(post),
        status,
        count: post ? 1 : 0,
      };
    });

    const pipelineStatus =
      latestJob?.status === "running" || latestWorkflow?.status === "running"
        ? "running"
        : latestJob?.status === "queued"
          ? "queued"
          : latestWorkflow?.status;

    return jsonOk({
      latestWorkflow: latestWorkflow
        ? {
            status: pipelineStatus ?? latestWorkflow.status,
            currentStage: latestWorkflow.currentStage,
            error: latestWorkflow.error || latestJob?.error,
          }
        : latestJob
          ? { status: pipelineStatus, currentStage: latestJob.status, error: latestJob.error }
          : undefined,
      latestJob: latestJob
        ? { status: latestJob.status, error: latestJob.error, jobType: latestJob.jobType, date: latestJob.executionDate }
        : null,
      topicsToday,
      researchCompleted: sourcesToday,
      postsGenerated: draftsToday,
      pendingApprovals: pending,
      approvedContent: approved,
      topicsInQueue,
      contentPublished: publishedMonth,
      failedWorkflows: failed,
      todayTopic: featured
        ? {
            id: String(featured._id),
            title: featured.title || fallbackTopic?.title || "Untitled post",
            description: featured.fullContent.slice(0, 400),
            pillarKey: fallbackTopic?.pillarKey ?? "",
            pillarName: pillar?.name ?? fallbackTopic?.pillarKey ?? "",
            keywords: fallbackTopic?.keywords ?? [],
            isToday: Boolean(todayPost),
            status: featured.status,
            scheduledDate: featured.scheduledDate,
            platforms: postPlatforms(featured),
            approvalStatus: featured.approvalStatus,
            approvalSource: featured.approvalSource,
            approvedAt: featured.approvedAt,
            publishingStatus: featured.publishingStatus,
            error: featured.error,
          }
        : null,
      pendingDrafts: pendingDrafts.map((draft) => {
        const topic = draft.topicId as { title?: string } | undefined;
        return {
          id: String(draft._id),
          platforms: postPlatforms(draft),
          scheduledDate: draft.scheduledDate,
          title: draft.title || topic?.title || draft.fullContent.slice(0, 80),
          createdAt: draft.createdAt,
        };
      }),
      calendar,
      latestIntel: deskIntel.map((item) => ({
        title: item.title,
        publisher: item.publisher,
        url: item.url,
        retrievedAt: item.retrievedAt,
        tag: item.reliability === "official" ? "Official" : item.publisher,
      })),
      recentAgents,
      workflowSteps: workflowProgress({
        status: pipelineStatus,
        currentStage: latestWorkflow?.currentStage,
        topicsToday,
        sourcesToday,
        draftsToday,
        pending,
        approvedToday,
      }),
      workflowLabel:
        pipelineStatus === "running"
          ? "In progress"
          : pipelineStatus === "queued"
            ? "Queued"
            : pipelineStatus === "completed"
              ? "Completed"
              : pipelineStatus === "failed"
                ? "Failed"
                : "Not Started",
      pillarPerformance: pillars
        .filter((item) => item.enabled || pillarCounts.has(item.key))
        .map((item) => {
          const count = pillarCounts.get(item.key) ?? 0;
          return {
            key: item.key,
            name: item.name,
            count,
            percent: monthTotal > 0 ? Math.round((count / monthTotal) * 100) : 0,
          };
        })
        .sort((a, b) => b.count - a.count),
      postsThisMonth: monthTotal,
      agentStatus: AGENT_GROUPS.map((group) => {
        const statuses = group.names.map((name) => latestByAgent.get(name)).filter(Boolean);
        const status = statuses.includes("failed") || statuses.includes("timeout")
          ? "failed"
          : statuses.includes("running") || statuses.includes("queued")
            ? "running"
            : statuses.includes("completed")
              ? "completed"
              : undefined;
        return { key: group.key, label: group.label, status: agentState(status) };
      }),
    });
  });
}
