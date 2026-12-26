import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { AgentRun } from "@/models/AgentRun";
import { ContentDraft } from "@/models/ContentDraft";
import { ResearchSource } from "@/models/ResearchSource";
import { Topic } from "@/models/Topic";
import { WorkflowRun } from "@/models/WorkflowRun";

export async function GET(request: Request) {
  return withClient(request, async (_user, client) => {
    const clientId = String(client._id);
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const [latestWorkflow, topicsToday, sourcesToday, draftsToday, pending, approved, failed, latestIntel, recentAgents] =
      await Promise.all([
        WorkflowRun.findOne({ clientId }).sort({ createdAt: -1 }).lean(),
        Topic.countDocuments({ clientId, createdAt: { $gte: start } }),
        ResearchSource.countDocuments({ retrievedAt: { $gte: start } }),
        ContentDraft.countDocuments({ clientId, createdAt: { $gte: start } }),
        ContentDraft.countDocuments({ clientId, status: "pending_approval" }),
        ContentDraft.countDocuments({ clientId, status: { $in: ["approved", "manually_published", "published"] } }),
        WorkflowRun.countDocuments({ clientId, status: "failed" }),
        ResearchSource.find().sort({ retrievedAt: -1 }).limit(8).lean(),
        AgentRun.find({ clientId }).sort({ createdAt: -1 }).limit(10).lean(),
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
