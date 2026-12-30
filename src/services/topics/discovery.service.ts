import { CONTENT_PILLARS, deskPillarKeysForClient } from "@/config/defaults";
import { slugify } from "@/lib/utils";
import { loadRecentIntelligence } from "@/services/research/ingestion.service";
import { loadAllPillarReferences } from "@/services/topics/evidence.service";
import { runAssignmentEditor } from "@/agents/assignment/agent";
import type { IntelligenceItem } from "@/lib/research/sources";
import { classifyStory, isDuplicateTopic, scorePostCandidate, topicMatchScore } from "@/lib/topics/scoring";
import { CURRENT_NEWS_DAYS, isReliable, publicationIsRecent } from "@/lib/verification/sources";
import { logger } from "@/lib/logging/logger";
import { Topic } from "@/models/Topic";
import { ContentDraft } from "@/models/ContentDraft";
import { ContentPillar } from "@/models/ContentPillar";
import type { ClientProfile, SourceReliability, TopicScoreBreakdown } from "@/types";

const DAY_MS = 24 * 60 * 60 * 1000;
const SKIP_COOLDOWN_DAYS = 7;
const MATCH_LIMIT = 3;
const CATEGORIES_OFFERED = 3;
const NEWS_PER_CATEGORY = 3;

export interface Pillar {
  key: string;
  topics: string[];
  name: string;
  description: string;
}

export interface TopicCandidate {
  item: IntelligenceItem;
  scores: TopicScoreBreakdown;
  pillarKey: string;
}

export function assignPillar(item: Pick<IntelligenceItem, "title" | "summary">, pillars: Pillar[]): string {
  const haystack = `${item.title} ${item.summary}`.toLowerCase();
  for (const pillar of pillars) {
    if (pillar.topics.some((topic) => haystack.includes(topic.toLowerCase().slice(0, 18)))) {
      return pillar.key;
    }
  }
  const keys = pillars.map((pillar) => pillar.key);
  return classifyStory(item.title, item.summary, keys) ?? classifyStory(`${item.title} ${item.summary}`, "", keys) ?? keys[0] ?? "business-ai-risk";
}

export async function enabledPillars(profile: ClientProfile): Promise<Pillar[]> {
  const pillars = await ContentPillar.find({ enabled: true }).lean();
  const all =
    pillars.length > 0
      ? pillars.map((pillar) => ({
          key: pillar.key,
          topics: pillar.topics ?? [],
          name: pillar.name,
          description: pillar.description ?? "",
        }))
      : CONTENT_PILLARS.map((pillar) => ({
          key: pillar.key,
          topics: [...pillar.topics],
          name: pillar.name,
          description: pillar.description,
        }));
  const keys = deskPillarKeysForClient(profile.pillarKeys);
  const chosen = all.filter((pillar) => keys.includes(pillar.key));
  return chosen.length ? chosen : all;
}

export async function usedTitles(clientId: string, repeatDays: number): Promise<string[]> {
  const used = await Topic.find({
    clientId,
    status: { $in: ["drafted", "published"] },
    $or: [
      { lastPublishedAt: { $gte: new Date(Date.now() - repeatDays * DAY_MS) } },
      { createdAt: { $gte: new Date(Date.now() - repeatDays * DAY_MS) } },
    ],
  })
    .select("title")
    .lean();
  return used.map((topic) => topic.title);
}

/** Stories that genuinely match an assignment. One shared word is not enough. */
export function matchEvidence(query: string, intelligence: IntelligenceItem[]): IntelligenceItem[] {
  return intelligence
    .filter((item) => item.retrieved && item.sourceId && item.summary.trim().length > 40)
    .map((item) => ({ item, score: topicMatchScore(query, item.title, item.summary) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MATCH_LIMIT)
    .map((row) => row.item);
}

function isCurrent(item: IntelligenceItem): boolean {
  return isReliable(item.reliability) && publicationIsRecent(item.publishedAt, CURRENT_NEWS_DAYS);
}

export async function rankTopicCandidates(clientId: string, profile: ClientProfile): Promise<TopicCandidate[]> {
  const intelligence = await loadRecentIntelligence(undefined, "posts").catch(() => []);
  const covered = await usedTitles(clientId, profile.topicRepeatDays);
  const skipped = await Topic.find({
    clientId,
    status: "skipped",
    updatedAt: { $gte: new Date(Date.now() - SKIP_COOLDOWN_DAYS * DAY_MS) },
  })
    .select("title sourceUrls")
    .lean();
  const used = await Topic.find({ clientId, kind: "breaking", status: { $in: ["drafted", "published"] } })
    .sort({ createdAt: -1 })
    .limit(200)
    .select("sourceUrls")
    .lean();
  const skippedTitles = new Set(skipped.map((topic) => topic.title));
  const usedUrls = new Set([...skipped, ...used].flatMap((topic) => topic.sourceUrls ?? []));
  const pillars = await enabledPillars(profile);

  return intelligence
    .filter((item) => item.retrieved && item.sourceId && item.summary.trim().length > 80 && isCurrent(item))
    .filter((item) => !usedUrls.has(item.url) && !skippedTitles.has(item.title) && !isDuplicateTopic(item.title, covered))
    .map((item) => ({
      item,
      scores: scorePostCandidate(item, covered),
      pillarKey: assignPillar(item, pillars),
    }))
    .sort((a, b) => b.scores.total - a.scores.total);
}

/** Categories ordered so the one used least recently comes first. */
export function rotatePillars(pillars: Pillar[], recentKeys: string[], seed = new Date().getUTCDate()): Pillar[] {
  const offset = pillars.length ? seed % pillars.length : 0;
  const rotated = [...pillars.slice(offset), ...pillars.slice(0, offset)];
  const recency = (key: string) => {
    const index = recentKeys.indexOf(key);
    return index < 0 ? Number.MAX_SAFE_INTEGER : index;
  };
  return rotated.sort((a, b) => recency(b.key) - recency(a.key));
}

async function recentPillarKeys(clientId: string): Promise<string[]> {
  const posts = await ContentDraft.find({ clientId }).sort({ createdAt: -1 }).limit(30).select("topicId").lean();
  const topics = await Topic.find({ _id: { $in: posts.map((post) => post.topicId) } }).select("pillarKey").lean();
  const byId = new Map(topics.map((topic) => [String(topic._id), topic.pillarKey as string]));
  return posts.flatMap((post) => byId.get(String(post.topicId)) ?? []);
}

interface Candidate {
  ref: string;
  pillarKey: string;
  item: IntelligenceItem;
  news: boolean;
}

async function candidatesFor(pillar: Pillar, news: TopicCandidate[]): Promise<Omit<Candidate, "ref">[]> {
  const stories = news
    .filter((candidate) => candidate.pillarKey === pillar.key)
    .slice(0, NEWS_PER_CATEGORY)
    .map((candidate) => ({ pillarKey: pillar.key, item: candidate.item, news: true }));
  const references = (await loadAllPillarReferences(pillar.key)).map((source) => ({
    pillarKey: pillar.key,
    news: false,
    item: {
      title: source.title,
      url: source.url,
      publisher: source.publisher,
      summary: source.extractedContent ?? "",
      reliability: (source.reliability ?? "reputable") as SourceReliability,
      sourceKey: "reference",
      cveIds: [],
      retrieved: true,
      sourceId: String(source._id),
    } satisfies IntelligenceItem,
  }));
  return [...stories, ...references];
}

export async function selectDeskAssignment(
  clientId: string,
  profile: ClientProfile,
  workflowRunId: string,
  used: string[] = [],
) {
  const pillars = await enabledPillars(profile);
  const previous = [...(await usedTitles(clientId, profile.topicRepeatDays)), ...used];
  const news = await rankTopicCandidates(clientId, profile);
  const tried = used.length
    ? (await Topic.find({ clientId, workflowRunId, status: "skipped" }).select("pillarKey").lean()).map((topic) => topic.pillarKey as string)
    : [];
  const order = rotatePillars(pillars, [...tried, ...(await recentPillarKeys(clientId))]);

  const offered: Pillar[] = [];
  const pool: Omit<Candidate, "ref">[] = [];
  for (const pillar of order) {
    if (offered.length >= CATEGORIES_OFFERED) break;
    const found = await candidatesFor(pillar, news);
    if (!found.length) continue;
    offered.push(pillar);
    pool.push(...found);
  }
  if (!pool.length) {
    logger.warn({ clientId }, "No evidence is available for any enabled category");
    return null;
  }
  const candidates: Candidate[] = pool.map((candidate, index) => ({ ...candidate, ref: `C${index + 1}` }));

  let title = "";
  let description = "";
  let pillarKey = offered[0].key;
  let question = "";
  let wantsBreaking = false;
  let chosen: Candidate[] = [];

  try {
    const assignment = await runAssignmentEditor({
      clientId,
      workflowRunId,
      profile,
      pillars: offered,
      previousTitles: previous.slice(-60),
      evidenceNotes: candidates.map(
        ({ ref, pillarKey: key, item, news: isNews }) =>
          `[${ref}] (${key}; ${isNews ? `news ${item.publishedAt?.toISOString().slice(0, 10)}` : "reference"}) ${item.publisher}: ${item.title}. ${item.summary.replace(/\s+/g, " ").slice(0, 220)}`,
      ),
    });
    title = assignment.assignmentTitle.trim();
    description = assignment.description.trim() || assignment.whyItMatters.trim();
    question = assignment.discussionQuestion.trim();
    wantsBreaking = assignment.kind.trim().toLowerCase() === "breaking";
    chosen = candidates.filter((candidate) => assignment.sourceRefs.some((ref) => ref.replace(/[[\]\s]/g, "").toUpperCase() === candidate.ref));
    if (offered.some((pillar) => pillar.key === assignment.pillarKey)) pillarKey = assignment.pillarKey;
    else if (chosen[0]) pillarKey = chosen[0].pillarKey;
    // Keep to one subject: drop sources picked from another category.
    chosen = chosen.filter((candidate) => candidate.pillarKey === pillarKey).slice(0, MATCH_LIMIT);
  } catch (error) {
    const { isControlError } = await import("@/services/automation/control");
    if (isControlError(error)) throw error;
    logger.warn({ err: error, clientId }, "Assignment editor failed; using a category subject");
    const pillar = offered[0];
    title = pillar.topics.find((topic) => !isDuplicateTopic(topic, previous)) ?? "";
    description = pillar.description || title;
  }

  if (!title || isDuplicateTopic(title, previous, 0.6)) return null;

  if (!chosen.length) {
    const inCategory = candidates.filter((candidate) => candidate.pillarKey === pillarKey);
    const matched = matchEvidence(`${title} ${description}`, inCategory.map((candidate) => candidate.item));
    chosen = inCategory.filter((candidate) => matched.includes(candidate.item));
    if (!chosen.length) chosen = inCategory.filter((candidate) => !candidate.news).slice(0, 2);
  }
  if (!chosen.length) return null;

  const stories = chosen.filter((candidate) => candidate.news);
  const breaking = stories.length > 0 && (wantsBreaking || stories.length === chosen.length);
  const sources = chosen.map((candidate) => candidate.item);
  return Topic.create({
    clientId,
    title,
    slug: `${slugify(title) || "topic"}-${crypto.randomUUID().slice(0, 8)}`,
    description: description.slice(0, 800) || title,
    pillarKey,
    kind: breaking ? "breaking" : "evergreen",
    status: "selected",
    originalityScore: 80,
    sourceIds: sources.flatMap((item) => (item.sourceId ? [item.sourceId] : [])),
    sourceUrls: sources.map((item) => item.url),
    cveIds: [...new Set(stories.flatMap((candidate) => candidate.item.cveIds))].slice(0, 10),
    discussionQuestion: question,
    keywords: title.split(/\W+/).filter((token) => token.length > 3).slice(0, 8),
    researchDate: new Date(),
    workflowRunId,
  });
}
