import { z } from "zod";
import { runTopicStrategist } from "@/agents/topic-strategist/agent";
import { isGlobalRegion, profileForTopic } from "@/lib/clients/profile";
import { loadClientProfile } from "@/lib/clients/scope";
import { humanise } from "@/lib/content/humanise";
import { connectDatabase } from "@/lib/database/connection";
import { UserError } from "@/lib/errors";
import { isCostLimitError } from "@/lib/llm/budget-error";
import { logger } from "@/lib/logging/logger";
import { isDuplicateTopic, scoreIdea } from "@/lib/topics/scoring";
import { slugify } from "@/lib/utils";
import { Topic } from "@/models/Topic";
import { assignPillar, enabledPillars, usedTitles } from "@/services/topics/discovery.service";
import { attachSourceLink, findStoredStories } from "@/services/topics/evidence.service";

export const sourceUrlSchema = z
  .string()
  .trim()
  .url()
  .max(2000)
  .refine((value) => /^https?:\/\//i.test(value), "Use a link that starts with https://");

export const ideasInputSchema = z.object({
  topic: z.string().trim().min(4).max(300),
  country: z.string().trim().max(80).optional(),
  sourceUrl: z.union([z.literal(""), sourceUrlSchema]).optional(),
});

/** Turns a rough topic into scored angles and saves them for the person to choose from. */
export async function createTopicIdeas(clientId: string, input: z.infer<typeof ideasInputSchema>) {
  await connectDatabase();
  const profile = profileForTopic(await loadClientProfile(clientId), { country: input.country });
  const source = input.sourceUrl ? await attachSourceLink(input.sourceUrl) : null;
  const [pillars, previousTitles, stories] = await Promise.all([
    enabledPillars(profile),
    usedTitles(clientId, profile.topicRepeatDays),
    findStoredStories(input.topic),
  ]);

  const ideas = await runTopicStrategist({
    clientId,
    profile,
    topic: input.topic,
    pillars,
    previousTitles,
    evidenceNotes: stories.map((story) => `${story.publisher}: ${story.title}`),
    sourceText: source ? `${source.title}\n${(source.extractedContent ?? "").slice(0, 2500)}` : undefined,
  }).catch((error) => {
    if (isCostLimitError(error)) throw error;
    logger.error({ err: error, clientId }, "Topic ideas could not be generated");
    throw new UserError("The AI provider did not return usable ideas. Try again, or check the provider in Settings.", 502);
  });

  const kept: string[] = [];
  const usable = ideas.filter((idea) => {
    const title = idea.title.trim();
    if (!title || isDuplicateTopic(title, kept, 0.8)) return false;
    // A CVE may only come from the editor or from stored evidence.
    const known = `${input.topic} ${source?.extractedContent ?? ""} ${stories.map((story) => `${story.title} ${story.extractedContent ?? ""}`).join(" ")}`.toUpperCase();
    if ((`${title} ${idea.description}`.toUpperCase().match(/CVE-\d{4}-\d{4,7}/g) ?? []).some((id) => !known.includes(id))) return false;
    kept.push(title);
    return true;
  });
  if (!usable.length) {
    throw new UserError("No usable ideas were returned. Try describing the topic differently or add a source link.");
  }

  const ideaBatchId = crypto.randomUUID();
  const ranked = usable
    .map((idea) => {
      const title = humanise(idea.title.trim());
      return { idea, title, scores: scoreIdea({ ...idea, title }, previousTitles) };
    })
    .sort((a, b) => b.scores.total - a.scores.total);
  const created = await Topic.insertMany(
    ranked.map(({ idea, title, scores }) => {
      const description = humanise(idea.description.trim()) || title;
      return {
        clientId,
        title,
        slug: `${slugify(title) || "topic"}-${crypto.randomUUID().slice(0, 8)}`,
        description: description.slice(0, 800),
        pillarKey: pillars.some((pillar) => pillar.key === idea.pillarKey)
          ? idea.pillarKey
          : assignPillar({ title: `${input.topic} ${title}`, summary: description }, pillars),
        kind: "evergreen",
        status: "suggested",
        origin: "manual",
        seedTopic: input.topic,
        ideaBatchId,
        ideaScores: scores,
        ideaReason: humanise(idea.reason.trim()),
        originalityScore: scores.originality,
        hook: humanise(idea.hook.trim()),
        audience: idea.audience.trim(),
        discussionQuestion: humanise(idea.discussionQuestion.trim()),
        ...(input.country && !isGlobalRegion(input.country) ? { country: input.country } : {}),
        researchDate: new Date(),
        sourceIds: source ? [source._id] : [],
        sourceUrls: source ? [source.url] : [],
        keywords: title.split(/\W+/).filter((token) => token.length > 3).slice(0, 8),
      };
    }),
  );
  return created
    .map((topic) => topic.toObject())
    .sort((a, b) => (b.ideaScores?.total ?? 0) - (a.ideaScores?.total ?? 0));
}

/** The most recent batch, so the choices survive a page reload. */
export async function latestTopicIdeas(clientId: string) {
  await connectDatabase();
  const newest = await Topic.findOne({ clientId, ideaBatchId: { $exists: true } })
    .sort({ createdAt: -1 })
    .select("ideaBatchId")
    .lean<{ ideaBatchId?: string }>();
  if (!newest?.ideaBatchId) return [];
  return Topic.find({ clientId, ideaBatchId: newest.ideaBatchId }).sort({ "ideaScores.total": -1 }).lean();
}
