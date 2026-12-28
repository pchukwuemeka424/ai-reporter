import { z } from "zod";
import { withClient } from "@/lib/api/guarded";
import { jsonOk } from "@/lib/api/http";
import { UserError } from "@/lib/errors";
import { ingestConfiguredSources } from "@/lib/research/sources";
import { assertSafeUrl } from "@/lib/security/ssrf";
import { isCveHeadline, isDeskEvidence } from "@/lib/topics/scoring";
import { slugify, truncate } from "@/lib/utils";
import { HIDDEN_TOPIC_STATUSES, RETIRED_PILLAR_KEYS } from "@/config/defaults";
import { ContentPillar } from "@/models/ContentPillar";
import { ResearchSource } from "@/models/ResearchSource";
import { ResearchSourceRegistry } from "@/models/ResearchSourceRegistry";
import { Topic } from "@/models/Topic";

const AI_TERMS = ["artificial intelligence", " ai ", "llm", "chatgpt", "openai", "generative", "prompt injection", "model", "deepfake", "phishing"];
const SAFETY_TERMS = ["deepfake", "child", "school", "grooming", "online safety", "safeguard", "parent"];
const BUSINESS_TERMS = ["business", "company", "board", "shadow ai", "confidential", "workplace", "organisation", "organization"];

function haystack(parts: Array<string | undefined>) {
  return ` ${parts.filter(Boolean).join(" ").toLowerCase()} `;
}

function categoriesFor(input: { title: string; summary: string; publisher: string }) {
  const text = haystack([input.title, input.summary, input.publisher]);
  const categories = new Set<string>(["latest"]);
  if (AI_TERMS.some((term) => text.includes(term))) categories.add("ai");
  if (SAFETY_TERMS.some((term) => text.includes(term))) categories.add("safety");
  if (BUSINESS_TERMS.some((term) => text.includes(term))) categories.add("business");
  return [...categories];
}

function tagsFor(input: { reliability: string; publisher: string; categories: string[] }) {
  const tags: string[] = [];
  if (input.categories.includes("ai")) tags.push("AI Security");
  if (input.categories.includes("safety")) tags.push("Online Safety");
  if (input.categories.includes("business")) tags.push("Business Risk");
  if (input.reliability === "official") tags.push("Official");
  if (tags.length === 0) tags.push(input.publisher);
  return [...new Set(tags)].slice(0, 4);
}

function startOfUtcDay(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export async function GET(request: Request) {
  return withClient(request, async (client) => {
    const [sources, registry, topics, pillars] = await Promise.all([
      ResearchSource.find().sort({ retrievedAt: -1 }).limit(500).lean(),
      ResearchSourceRegistry.find().sort({ name: 1 }).lean(),
      Topic.find({ clientId: client._id, status: { $nin: HIDDEN_TOPIC_STATUSES } })
        .sort({ "scores.total": -1, createdAt: -1 })
        .limit(20)
        .lean(),
      ContentPillar.find().lean(),
    ]);
    const pillarName = new Map(pillars.map((pillar) => [pillar.key, pillar.name]));
    const today = startOfUtcDay();
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const items = sources
      .filter((source) => !isCveHeadline(source.title, source.extractedContent || ""))
      .filter((source) => isDeskEvidence(source.title, source.extractedContent || ""))
      .map((source) => {
        const summary = truncate(source.extractedContent || source.title, 220);
        const categories = categoriesFor({
          title: source.title,
          summary: source.extractedContent || "",
          publisher: source.publisher,
        });
        return {
          id: String(source._id),
          title: source.title,
          publisher: source.publisher,
          url: source.url,
          summary,
          verificationStatus: source.verificationStatus,
          reliability: source.reliability,
          sourceKey: source.sourceKey,
          retrievedAt: source.retrievedAt,
          publishedAt: source.publishedAt,
          categories,
          tags: tagsFor({
            reliability: source.reliability,
            publisher: source.publisher,
            categories,
          }),
        };
      });

    const recent = items.filter((item) => new Date(item.retrievedAt) >= weekAgo);
    const aiItems = recent.filter((item) => item.categories.includes("ai"));
    const safetyItems = recent.filter((item) => item.categories.includes("safety"));
    const enabled = registry.filter((item) => item.enabled).length;
    const deskTopics = topics.filter(
      (topic) => !isCveHeadline(topic.title, topic.description || "") && !RETIRED_PILLAR_KEYS.includes(topic.pillarKey),
    );

    return jsonOk({
      sources: items,
      registry,
      topics: deskTopics.map((topic) => ({
        id: String(topic._id),
        title: topic.title,
        pillarKey: topic.pillarKey,
        pillarName: pillarName.get(topic.pillarKey) ?? topic.pillarKey,
        scores: topic.scores,
        status: topic.status,
      })),
      stats: {
        newDevelopments: recent.length,
        newToday: recent.filter((item) => new Date(item.retrievedAt) >= today).length,
        aiSecurityUpdates: aiItems.length,
        aiToday: aiItems.filter((item) => new Date(item.retrievedAt) >= today).length,
        safetyUpdates: safetyItems.length,
        verifiedSources: registry.length,
        sourcesEnabled: enabled,
        sourcesDisabled: registry.length - enabled,
        topicOpportunities: deskTopics.filter((topic) => !["published"].includes(topic.status)).length,
      },
    });
  });
}

export async function POST(request: Request) {
  return withClient(
    request,
    async () => {
      const body = z
        .discriminatedUnion("action", [
          z.object({ action: z.literal("refresh") }),
          z.object({
            action: z.literal("add-source"),
            name: z.string().trim().min(2).max(80),
            publisher: z.string().trim().min(2).max(80),
            url: z.string().trim().url(),
          }),
        ])
        .parse(await request.json());

      if (body.action === "refresh") {
        const items = await ingestConfiguredSources();
        return jsonOk({ refreshed: items.length });
      }

      try {
        await assertSafeUrl(body.url);
      } catch (error) {
        throw new UserError(error instanceof Error ? error.message : "That source URL is not allowed.");
      }
      const key = slugify(body.name) || `source-${Date.now()}`;
      const existing = await ResearchSourceRegistry.findOne({ $or: [{ key }, { url: body.url }] }).lean();
      if (existing) throw new UserError("That source is already in the registry.");
      const source = await ResearchSourceRegistry.create({
        key,
        name: body.name,
        publisher: body.publisher,
        type: "rss",
        url: body.url,
        reliability: "reputable",
        enabled: true,
      });
      return jsonOk(source, 201);
    },
    { mutate: true, limit: 8 },
  );
}

export async function PATCH(request: Request) {
  return withClient(
    request,
    async () => {
      const body = z.object({ id: z.string(), enabled: z.boolean() }).parse(await request.json());
      const source = await ResearchSourceRegistry.findByIdAndUpdate(body.id, { enabled: body.enabled }, { new: true }).lean();
      if (!source) throw new UserError("Source not found.", 404);
      return jsonOk(source);
    },
    { mutate: true },
  );
}
