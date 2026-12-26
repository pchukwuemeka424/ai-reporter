import { CONTENT_PILLARS } from "@/config/defaults";
import { slugify } from "@/lib/utils";
import { loadRecentIntelligence } from "@/services/research/ingestion.service";
import type { IntelligenceItem } from "@/lib/research/sources";
import { isDuplicateTopic, scoreTopicCandidate } from "@/lib/topics/scoring";
import { Topic } from "@/models/Topic";
import { ContentPillar } from "@/models/ContentPillar";
import type { ClientProfile, TopicScoreBreakdown } from "@/types";

const DAY_MS = 24 * 60 * 60 * 1000;
const RUNNERS_UP = 8;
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
  return pillars[0]?.key ?? "ai-everyday-security";
}

async function enabledPillars(profile: ClientProfile): Promise<Pillar[]> {
  const pillars = await ContentPillar.find({ enabled: true }).lean();
  const all =
    pillars.length > 0
      ? pillars.map((pillar) => ({ key: pillar.key, topics: pillar.topics ?? [], name: pillar.name }))
      : CONTENT_PILLARS.map((pillar) => ({ key: pillar.key, topics: [...pillar.topics], name: pillar.name }));
  const chosen = profile.pillarKeys.length ? all.filter((pillar) => profile.pillarKeys.includes(pillar.key)) : all;
  return chosen.length ? chosen : all;
}

async function usedTitles(clientId: string, repeatDays: number): Promise<string[]> {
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

export async function rankTopicCandidates(clientId: string, profile: ClientProfile): Promise<TopicCandidate[]> {
  const intelligence = await loadRecentIntelligence();
  if (intelligence.length === 0) {
    throw new Error("No research sources were successfully retrieved");
  }

  const covered = await usedTitles(clientId, profile.topicRepeatDays);
  const skipped = await Topic.find({
    clientId,
    status: "skipped",
    updatedAt: { $gte: new Date(Date.now() - SKIP_COOLDOWN_DAYS * DAY_MS) },
  })
    .select("title")
    .lean();
  const skippedTitles = new Set(skipped.map((topic) => topic.title));
  const pillars = await enabledPillars(profile);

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

async function saveCandidate(
  clientId: string,
  candidate: TopicCandidate,
  workflowRunId: string,
  status: "selected" | "discovered",
) {
  return Topic.findOneAndUpdate(
    { clientId, title: candidate.item.title, status: "discovered" },
    {
      $set: { ...topicFields(candidate, workflowRunId), status },
      $setOnInsert: { clientId, slug: `${slugify(candidate.item.title)}-${crypto.randomUUID().slice(0, 8)}` },
    },
    { upsert: true, returnDocument: "after" },
  );
}

export function selectCandidate(clientId: string, candidate: TopicCandidate, workflowRunId: string) {
  return saveCandidate(clientId, candidate, workflowRunId, "selected");
}

export async function saveRunnersUp(clientId: string, candidates: TopicCandidate[], workflowRunId: string): Promise<void> {
  for (const candidate of candidates.slice(0, RUNNERS_UP)) {
    await saveCandidate(clientId, candidate, workflowRunId, "discovered");
  }
}

export async function selectEvergreenTopic(clientId: string, profile: ClientProfile, workflowRunId: string) {
  const pillars = await enabledPillars(profile);
  const pillar = pillars[new Date().getDate() % pillars.length];
  const title = `${pillar.name}: practical controls for current risk`;
  if (isDuplicateTopic(title, await usedTitles(clientId, profile.topicRepeatDays), 0.7)) {
    return null;
  }
  return Topic.create({
    clientId,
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
