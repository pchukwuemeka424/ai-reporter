import { withAuth } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { connectDatabase } from "@/lib/database/connection";
import { AgentRun } from "@/models/AgentRun";
import { ContentDraft } from "@/models/ContentDraft";
import { ResearchSource } from "@/models/ResearchSource";
import { Topic } from "@/models/Topic";
import { WorkflowRun } from "@/models/WorkflowRun";

export async function GET(request: Request) {
  return withAuth(request, async () => {
    await connectDatabase();
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const [
      latestWorkflow,
      topicsToday,
      sourcesToday,
      draftsToday,
      pending,
      approved,
      failed,
      latestIntel,
      recentAgents,
    ] = await Promise.all([
      WorkflowRun.findOne().sort({ createdAt: -1 }).lean(),
      Topic.countDocuments({ createdAt: { $gte: start } }),
      ResearchSource.countDocuments({ retrievedAt: { $gte: start } }),
      ContentDraft.countDocuments({ createdAt: { $gte: start } }),
      ContentDraft.countDocuments({ status: "pending_approval" }),
      ContentDraft.countDocuments({ status: { $in: ["approved", "manually_published"] } }),
      WorkflowRun.countDocuments({ status: "failed" }),
      ResearchSource.find().sort({ retrievedAt: -1 }).limit(8).lean(),
      AgentRun.find().sort({ createdAt: -1 }).limit(10).lean(),
    ]);

    return jsonOk({
      latestWorkflow,
      topicsToday,
      researchCompleted: sourcesToday,
      postsGenerated: draftsToday,
      pendingApprovals: pending,
      approvedContent: approved,
      failedWorkflows: failed,
      latestIntel,
      recentAgents,
    });
  });
}
