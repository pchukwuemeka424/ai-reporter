import { CONTENT_PILLARS } from "@/config/defaults";
import { slugify } from "@/lib/utils";
import { ingestConfiguredSources, type IntelligenceItem } from "@/lib/research/sources";
import { isDuplicateTopic, scoreTopicCandidate } from "@/lib/topics/scoring";
import { Topic } from "@/models/Topic";
import { ContentPillar } from "@/models/ContentPillar";
import { getSettings } from "@/services/settings/settings.service";
import { retrieveRelevantChunks } from "@/lib/rag/retrieve";

function assignPillar(item: IntelligenceItem, pillars: Array<{ key: string; topics: string[]; name: string }>): string {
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

export async function discoverAndSelectTopics(workflowRunId: string) {
  const settings = await getSettings();
  const intelligence = await ingestConfiguredSources(workflowRunId);
  if (intelligence.length === 0) {
    throw new Error("No research sources were successfully retrieved");
  }

  const repeatDays = settings.topicRepeatDays ?? 90;
  const since = new Date(Date.now() - repeatDays * 24 * 60 * 60 * 1000);
  const previous = await Topic.find({
    $or: [{ lastPublishedAt: { $gte: since } }, { createdAt: { $gte: since } }],
  })
    .select("title")
    .lean();
  const previousTitles = previous.map((topic) => topic.title);

  const pillars = await ContentPillar.find({ enabled: true }).lean();
  const enabledPillars =
    pillars.length > 0
      ? pillars.map((pillar) => ({ key: pillar.key, topics: pillar.topics ?? [], name: pillar.name }))
      : CONTENT_PILLARS.map((pillar) => ({
          key: pillar.key,
          topics: [...pillar.topics],
          name: pillar.name,
        }));

  const scored = intelligence
    .filter((item) => item.retrieved && item.summary.trim().length > 40)
    .filter((item) => !isDuplicateTopic(item.title, previousTitles))
    .map((item) => ({
      item,
      scores: scoreTopicCandidate(item, previousTitles),
      pillarKey: assignPillar(item, enabledPillars),
    }))
    .sort((a, b) => b.scores.total - a.scores.total);

  if (scored.length === 0) {
    const evergreen = enabledPillars[new Date().getDate() % enabledPillars.length];
    const rag = await retrieveRelevantChunks(`${evergreen.name} security guidance`).catch(() => []);
    const title = `${evergreen.name}: practical controls for current risk`;
    if (isDuplicateTopic(title, previousTitles, 0.7)) {
      throw new Error("No original topics available after archive comparison");
    }
    const topic = await Topic.create({
      title,
      slug: `${slugify(title)}-${Date.now()}`,
      description: rag[0]?.text.slice(0, 500) || evergreen.topics[0],
      pillarKey: evergreen.key,
      kind: "evergreen",
      status: "selected",
      originalityScore: 70,
      scores: {
        relevance: 70,
        freshness: 40,
        significance: 65,
        audienceInterest: 70,
        evidence: rag.length ? 75 : 50,
        originality: 70,
        total: 64,
      },
      sourceUrls: rag.map((chunk) => chunk.sourceUrl).filter((url): url is string => Boolean(url)),
      researchDate: new Date(),
      workflowRunId,
    });
    return { intelligence, candidates: [], selected: [topic] };
  }

  const selectedCount = settings.dailyTopicCount ?? 1;
  const selectedDocs: Array<{ _id: unknown; title: string }> = [];
  for (const candidate of scored.slice(0, selectedCount)) {
    const topic = await Topic.create({
      title: candidate.item.title,
      slug: `${slugify(candidate.item.title)}-${Date.now()}-${selectedDocs.length}`,
      description: candidate.item.summary.slice(0, 800),
      pillarKey: candidate.pillarKey,
      kind: "breaking",
      status: "selected",
      originalityScore: candidate.scores.originality,
      scores: candidate.scores,
      sourceUrls: [candidate.item.url],
      cveIds: candidate.item.cveIds,
      keywords: candidate.item.cveIds,
      researchDate: new Date(),
      workflowRunId,
    });
    selectedDocs.push(topic);
  }

  for (const candidate of scored.slice(selectedCount, selectedCount + 8)) {
    await Topic.create({
      title: candidate.item.title,
      slug: `${slugify(candidate.item.title)}-${Date.now()}-${candidate.scores.total}`,
      description: candidate.item.summary.slice(0, 800),
      pillarKey: candidate.pillarKey,
      kind: "breaking",
      status: "discovered",
      originalityScore: candidate.scores.originality,
      scores: candidate.scores,
      sourceUrls: [candidate.item.url],
      cveIds: candidate.item.cveIds,
      researchDate: new Date(),
      workflowRunId,
    });
  }

  return { intelligence, candidates: scored, selected: selectedDocs };
}
