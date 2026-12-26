import { CONTENT_PILLARS } from "@/config/defaults";
import { slugify } from "@/lib/utils";
import { ingestConfiguredSources, type IntelligenceItem } from "@/lib/research/sources";
import { isDuplicateTopic, scoreTopicCandidate } from "@/lib/topics/scoring";
import { Topic } from "@/models/Topic";
import { ContentPillar } from "@/models/ContentPillar";
import { getSettings } from "@/services/settings/settings.service";
import type { TopicScoreBreakdown } from "@/types";

const DAY_MS = 24 * 60 * 60 * 1000;
const RUNNERS_UP = 8;
/** How long a topic that failed verification is left alone before it may be tried again. */
const SKIP_COOLDOWN_DAYS = 7;

interface Pillar {
  key: string;
  topics: string[];
  name: string;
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
  if (/(deepfake|groom|sextortion|child)/.test(haystack)) return "deepfakes-child-protection";
  if (/(cve-|vulnerab|patch|injection|xss)/.test(haystack)) return "cybersecurity-vulnerabilities";
  if (/(agent|mcp|prompt injection)/.test(haystack)) return "ai-agent-security";
  if (/(leak|dlp|exfiltrat)/.test(haystack)) return "data-loss-prevention";
  if (/(llm|model|jailbreak|uncensor)/.test(haystack)) return "uncensored-ai-llm-security";
  return "ai-everyday-security";
}

async function enabledPillars(): Promise<Pillar[]> {
  const pillars = await ContentPillar.find({ enabled: true }).lean();
  return pillars.length > 0
    ? pillars.map((pillar) => ({ key: pillar.key, topics: pillar.topics ?? [], name: pillar.name }))
    : CONTENT_PILLARS.map((pillar) => ({ key: pillar.key, topics: [...pillar.topics], name: pillar.name }));
}

/** Titles that count as already covered. Topics that were only considered do not. */
async function usedTitles(repeatDays: number): Promise<string[]> {
  const used = await Topic.find({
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

export async function rankTopicCandidates(workflowRunId: string): Promise<TopicCandidate[]> {
  const settings = await getSettings();
  const intelligence = await ingestConfiguredSources(workflowRunId);
  if (intelligence.length === 0) {
    throw new Error("No research sources were successfully retrieved");
  }

  const covered = await usedTitles(settings.topicRepeatDays ?? 90);
  const skipped = await Topic.find({
    status: "skipped",
    updatedAt: { $gte: new Date(Date.now() - SKIP_COOLDOWN_DAYS * DAY_MS) },
  })
    .select("title")
    .lean();
  const skippedTitles = new Set(skipped.map((topic) => topic.title));
  const pillars = await enabledPillars();

  return intelligence
    .filter((item) => item.retrieved && item.sourceId && item.summary.trim().length > 40)
    .filter((item) => !skippedTitles.has(item.title) && !isDuplicateTopic(item.title, covered))
    .map((item) => ({
      item,
      scores: scoreTopicCandidate(item, covered),
      pillarKey: assignPillar(item, pillars),
    }))
    .sort((a, b) => b.scores.total - a.scores.total);
}

function topicFields(candidate: TopicCandidate, workflowRunId: string) {
  const { item, scores, pillarKey } = candidate;
  return {
    description: item.summary.slice(0, 800),
    pillarKey,
    kind: "breaking",
    originalityScore: scores.originality,
    scores,
    sourceIds: [item.sourceId],
    sourceUrls: [item.url],
    cveIds: item.cveIds,
    keywords: item.cveIds,
    researchDate: new Date(),
    workflowRunId,
  };
}

/** Reuses the stored runner-up when there is one, so a topic is never listed twice. */
async function saveCandidate(candidate: TopicCandidate, workflowRunId: string, status: "selected" | "discovered") {
  return Topic.findOneAndUpdate(
    { title: candidate.item.title, status: "discovered" },
    {
      $set: { ...topicFields(candidate, workflowRunId), status },
      $setOnInsert: { slug: `${slugify(candidate.item.title)}-${crypto.randomUUID().slice(0, 8)}` },
    },
    { upsert: true, returnDocument: "after" },
  );
}

export function selectCandidate(candidate: TopicCandidate, workflowRunId: string) {
  return saveCandidate(candidate, workflowRunId, "selected");
}

export async function saveRunnersUp(candidates: TopicCandidate[], workflowRunId: string): Promise<void> {
  for (const candidate of candidates.slice(0, RUNNERS_UP)) {
    await saveCandidate(candidate, workflowRunId, "discovered");
  }
}

/** Fallback for days when no news item could be used. Evidence comes from the knowledge base. */
export async function selectEvergreenTopic(workflowRunId: string) {
  const settings = await getSettings();
  const pillars = await enabledPillars();
  const pillar = pillars[new Date().getDate() % pillars.length];
  const title = `${pillar.name}: practical controls for current risk`;
  if (isDuplicateTopic(title, await usedTitles(settings.topicRepeatDays ?? 90), 0.7)) {
    return null;
  }
  return Topic.create({
    title,
    slug: `${slugify(title)}-${crypto.randomUUID().slice(0, 8)}`,
    description: pillar.topics[0] ?? pillar.name,
    pillarKey: pillar.key,
    kind: "evergreen",
    status: "selected",
    originalityScore: 70,
    researchDate: new Date(),
    workflowRunId,
  });
}
