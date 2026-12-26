import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { Topic } from "@/models/Topic";
import { ContentDraft } from "@/models/ContentDraft";
import { ContentPillar } from "@/models/ContentPillar";

export async function GET(request: Request) {
  return withClient(request, async (_user, client) => {
    const clientId = String(client._id);
    const [topics, drafts, pillars] = await Promise.all([
      Topic.find({ clientId }).sort({ researchDate: -1 }).limit(60).lean(),
      ContentDraft.find({ clientId, status: { $in: ["approved", "manually_published", "pending_approval"] } })
        .sort({ createdAt: -1 })
        .limit(60)
        .lean(),
      ContentPillar.find().lean(),
    ]);
    const distribution = pillars.map((pillar) => ({
      key: pillar.key,
      name: pillar.name,
      count: topics.filter((topic) => topic.pillarKey === pillar.key).length,
    }));
    return jsonOk({ topics, drafts, distribution });
  });
}
