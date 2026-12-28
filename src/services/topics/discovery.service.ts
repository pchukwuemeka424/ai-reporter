import { CONTENT_PILLARS, deskPillarKeysForClient, VIBE_PILLAR_KEY } from "@/config/defaults";
import { slugify } from "@/lib/utils";
import { loadRecentIntelligence } from "@/services/research/ingestion.service";
import { runAssignmentEditor } from "@/agents/assignment/agent";
import type { IntelligenceItem } from "@/lib/research/sources";
import { isCveHeadline, isDuplicateTopic, isVibeCodingStory, overlapScore, scoreTopicCandidate } from "@/lib/topics/scoring";
import { Topic } from "@/models/Topic";
import { ContentPillar } from "@/models/ContentPillar";
import type { ClientProfile, TopicScoreBreakdown } from "@/types";

const DAY_MS = 24 * 60 * 60 * 1000;
const RUNNERS_UP = 8;
const SKIP_COOLDOWN_DAYS = 7;
const MATCH_LIMIT = 4;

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
  if (isVibeCodingStory(item.title, item.summary) && pillars.some((pillar) => pillar.key === VIBE_PILLAR_KEY)) {
    return VIBE_PILLAR_KEY;
  }
  if (/(deepfake|synthetic media|image ai|impersonat)/.test(haystack)) return "deepfake-image-ai";
  if (/(child|school|pupil|parent|groom)/.test(haystack)) return "schools-and-children";
  if (/(agent|mcp|prompt injection|copilot)/.test(haystack)) return "ai-agents-everyday";
  if (/(phish|uncensor|jailbreak|social engineering)/.test(haystack)) return "uncensored-ai-phishing";
  if (/(voice clon|attacker|fraud|scam)/.test(haystack)) return "ai-attacker-tradecraft";
  return pillars[0]?.key ?? "business-ai-risk";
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

export function matchEvidence(query: string, intelligence: IntelligenceItem[]): IntelligenceItem[] {
  return intelligence
    .filter((item) => item.retrieved && item.sourceId && item.summary.trim().length > 40 && !isCveHeadline(item.title, item.summary))
    .map((item) => ({ item, score: overlapScore(query, `${item.title} ${item.summary}`) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MATCH_LIMIT)
    .map((row) => row.item);
}

export async function rankTopicCandidates(clientId: string, profile: ClientProfile): Promise<TopicCandidate[]> {
  const intelligence = await loadRecentIntelligence().catch(() => []);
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
    .filter((item) => !isCveHeadline(item.title, item.summary))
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
    kind: "breaking" as const,
    originalityScore: scores.originality,
    scores,
    sourceIds: [item.sourceId],
    sourceUrls: [item.url],
    keywords: item.title.split(/\W+/).filter((token) => token.length > 3).slice(0, 8),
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

export async function selectDeskAssignment(
  clientId: string,
  profile: ClientProfile,
  workflowRunId: string,
  used: string[] = [],
) {
  const pillars = await enabledPillars(profile);
  const previous = [...(await usedTitles(clientId, profile.topicRepeatDays)), ...used];
  const intelligence = await loadRecentIntelligence().catch(() => []);
  const evidenceNotes = intelligence
    .filter((item) => !isCveHeadline(item.title, item.summary))
    .slice(0, 12)
    .map((item) => `${item.publisher}: ${item.title}`);

  let title = "";
  let description = "";
  let pillarKey = pillars[new Date().getDate() % pillars.length]?.key ?? "business-ai-risk";
  let question = "";

  try {
    const assignment = await runAssignmentEditor({
      clientId,
      workflowRunId,
      profile,
      pillars,
      previousTitles: previous,
      evidenceNotes,
    });
    title = assignment.assignmentTitle.trim();
    description = assignment.description.trim() || assignment.whyItMatters.trim();
    if (pillars.some((pillar) => pillar.key === assignment.pillarKey)) pillarKey = assignment.pillarKey;
    question = assignment.discussionQuestion.trim();
  } catch (error) {
    const { isControlError } = await import("@/services/automation/control");
    if (isControlError(error)) throw error;
    const pillar = pillars[new Date().getDate() % pillars.length] ?? pillars[0];
    const beat = pillar?.topics[new Date().getDate() % Math.max(pillar.topics.length, 1)] ?? pillar?.name ?? "AI risk";
    title = `Why ${beat.charAt(0).toLowerCase()}${beat.slice(1)} is now a board-level question`;
    description = pillar?.description ?? beat;
    pillarKey = pillar?.key ?? pillarKey;
  }

  if (!title || isCveHeadline(title, description) || isDuplicateTopic(title, previous, 0.7)) {
    return null;
  }

  const matched = matchEvidence(`${title} ${description} ${pillarKey}`, intelligence);
  return Topic.create({
    clientId,
    title,
    slug: `${slugify(title)}-${crypto.randomUUID().slice(0, 8)}`,
    description: description.slice(0, 800) || title,
    pillarKey,
    kind: matched.length ? "breaking" : "evergreen",
    status: "selected",
    originalityScore: 80,
    sourceIds: matched.flatMap((item) => (item.sourceId ? [item.sourceId] : [])),
    sourceUrls: matched.map((item) => item.url),
    discussionQuestion: question,
    keywords: title.split(/\W+/).filter((token) => token.length > 3).slice(0, 8),
    researchDate: new Date(),
    workflowRunId,
  });
}

export async function selectEvergreenTopic(clientId: string, profile: ClientProfile, workflowRunId: string) {
  return selectDeskAssignment(clientId, profile, workflowRunId);
}
