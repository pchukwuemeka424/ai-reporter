import { TOPIC_SCORE_WEIGHTS } from "@/config/defaults";
import type { TopicScoreBreakdown } from "@/types";
import type { IntelligenceItem } from "@/lib/research/sources";

const SECURITY_TERMS = [
  "cve",
  "vulnerability",
  "exploit",
  "ransomware",
  "phishing",
  "breach",
  "malware",
  "zero-day",
  "patch",
  "deepfake",
  "prompt injection",
  "data leak",
  "privacy",
  "authentication",
];

export function scoreFreshness(publishedAt: Date | undefined, now = new Date()): number {
  if (!publishedAt) return 40;
  const ageHours = (now.getTime() - publishedAt.getTime()) / 36e5;
  if (ageHours <= 24) return 100;
  if (ageHours <= 72) return 85;
  if (ageHours <= 168) return 70;
  if (ageHours <= 720) return 45;
  return 20;
}

export function scoreRelevance(text: string): number {
  const haystack = text.toLowerCase();
  const hits = SECURITY_TERMS.filter((term) => haystack.includes(term)).length;
  return Math.min(100, 35 + hits * 10);
}

export function scoreSignificance(item: IntelligenceItem): number {
  if (item.sourceKey === "cisa-kev") return 95;
  if (item.cveIds.length > 0) return 85;
  if (item.reliability === "official") return 80;
  if (item.reliability === "reputable") return 65;
  return 45;
}

export function scoreEvidence(item: IntelligenceItem): number {
  if (!item.retrieved) return 0;
  if (item.summary.length > 800) return 90;
  if (item.summary.length > 200) return 70;
  return 45;
}

export function jaccard(a: string, b: string): number {
  const left = new Set(a.toLowerCase().split(/\W+/).filter((token) => token.length > 3));
  const right = new Set(b.toLowerCase().split(/\W+/).filter((token) => token.length > 3));
  if (left.size === 0 || right.size === 0) return 0;
  let intersection = 0;
  for (const token of left) {
    if (right.has(token)) intersection += 1;
  }
  return intersection / new Set([...left, ...right]).size;
}

export function scoreOriginality(title: string, previousTitles: string[]): number {
  if (previousTitles.length === 0) return 90;
  const maxSimilarity = Math.max(...previousTitles.map((previous) => jaccard(title, previous)));
  return Math.round((1 - maxSimilarity) * 100);
}

export function isDuplicateTopic(title: string, previousTitles: string[], threshold = 0.55): boolean {
  return previousTitles.some((previous) => jaccard(title, previous) >= threshold);
}

export function scoreTopicCandidate(
  item: IntelligenceItem,
  previousTitles: string[],
  now = new Date(),
): TopicScoreBreakdown {
  const relevance = scoreRelevance(`${item.title} ${item.summary}`);
  const freshness = scoreFreshness(item.publishedAt, now);
  const significance = scoreSignificance(item);
  const audienceInterest = Math.round((relevance + significance) / 2);
  const evidence = scoreEvidence(item);
  const originality = scoreOriginality(item.title, previousTitles);
  const total = Math.round(
    relevance * TOPIC_SCORE_WEIGHTS.relevance +
      freshness * TOPIC_SCORE_WEIGHTS.freshness +
      significance * TOPIC_SCORE_WEIGHTS.significance +
      audienceInterest * TOPIC_SCORE_WEIGHTS.audienceInterest +
      evidence * TOPIC_SCORE_WEIGHTS.evidence +
      originality * TOPIC_SCORE_WEIGHTS.originality,
  );

  return { relevance, freshness, significance, audienceInterest, evidence, originality, total };
}
