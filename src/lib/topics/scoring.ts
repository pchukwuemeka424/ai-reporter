import { IDEA_SCORE_WEIGHTS, TOPIC_SCORE_WEIGHTS } from "@/config/defaults";
import type { IdeaScores, TopicScoreBreakdown } from "@/types";
import type { IntelligenceItem } from "@/lib/research/sources";

const DESK_TERMS = [
  "artificial intelligence",
  "generative",
  "llm",
  "chatgpt",
  "deepfake",
  "phishing",
  "impersonat",
  "voice clon",
  "uncensor",
  "jailbreak",
  "prompt injection",
  "shadow ai",
  "child",
  "school",
  "privacy",
  "social engineering",
  "copilot",
  "agent",
  "vibe cod",
  "ai-generated code",
];

const VIBE_CODING =
  /\b(vibe[- ]?cod(?:e|ed|er|ers|ing)|ai[- ](?:generated|written|built) (?:code|app|apps|website|websites|software)|ai coding (?:tool|tools|assistant|assistants|agent|agents))\b/i;
const CODE_TOOL = /\b(lovable|replit|windsurf|bolt\.new|claude code|github copilot|cursor (?:ai|ide|editor))\b/i;
const CODE_EXPOSURE = /\b(expos(?:e|ed|es|ing)|leak(?:s|ed|ing)?|vulnerabilit(?:y|ies)|misconfigur\w+|api keys?|secrets)\b/i;

const AI_SIGNAL =
  /\b(ai|llm|chatgpt|openai|gpt-?\d|deepfake|phishing|copilot|generative|uncensor|jailbreak|prompt injection|shadow ai|synthetic media|voice clon|impersonat|agentic)\b/i;
const RISK_SIGNAL =
  /\b(risk|attacker|threat|fraud|scam|breach|privacy|safety|safeguard|security|child|school|pupil|parent|groom|abuse|impersonat|phishing|deepfake|injection|malware|social engineering|cyber)\b|attack/i;
const DESK_CRAFT =
  /\b(deepfake|phishing|jailbreak|uncensor|prompt injection|shadow ai|voice clon|synthetic media|social engineering)\b/i;

export function isVibeCodingStory(title: string, summary = ""): boolean {
  const haystack = `${title} ${summary.slice(0, 700)}`;
  return VIBE_CODING.test(haystack) || (CODE_TOOL.test(haystack) && (CODE_EXPOSURE.test(haystack) || RISK_SIGNAL.test(haystack)));
}

export function isCveHeadline(title: string, summary = ""): boolean {
  // Reports on AI-built apps often cite a CVE in the body. That does not make them a bulletin.
  if (VIBE_CODING.test(title) && !/cve-\d{4}-\d{4,7}/i.test(title)) return false;
  const haystack = `${title} ${summary}`.toLowerCase();
  return /cve-\d{4}-\d{4,7}/i.test(haystack) || /\b(known exploited vulnerability|nvd published)\b/.test(haystack);
}

/** Evidence must serve AI-risk reporting. Generic product news and ordinary breaches stay off the desk. */
export function isDeskEvidence(title: string, summary = ""): boolean {
  if (isCveHeadline(title, summary)) return false;
  const haystack = `${title} ${summary.slice(0, 700)}`;
  if (DESK_CRAFT.test(haystack) || isVibeCodingStory(title, summary)) return true;
  return AI_SIGNAL.test(haystack) && RISK_SIGNAL.test(haystack);
}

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
  const hits = DESK_TERMS.filter((term) => haystack.includes(term)).length;
  const deskBoost = isDeskEvidence(text) ? 18 : 0;
  return Math.min(100, 30 + hits * 12 + deskBoost);
}

export function scoreSignificance(item: IntelligenceItem): number {
  if (isCveHeadline(item.title, item.summary)) return 10;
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

/** Totals the strategist's estimates. Originality is capped by how close the title is to past topics. */
export function scoreIdea(idea: Omit<IdeaScores, "total"> & { title: string }, previousTitles: string[]): IdeaScores {
  const clamp = (value: number) => Math.max(0, Math.min(100, Math.round(value)));
  const scores = {
    hookStrength: clamp(idea.hookStrength),
    discussionPotential: clamp(idea.discussionPotential),
    audienceRelevance: clamp(idea.audienceRelevance),
    leadPotential: clamp(idea.leadPotential),
    originality: previousTitles.length
      ? Math.min(clamp(idea.originality), scoreOriginality(idea.title, previousTitles))
      : clamp(idea.originality),
  };
  const total = Math.round(
    (Object.keys(IDEA_SCORE_WEIGHTS) as Array<keyof typeof IDEA_SCORE_WEIGHTS>).reduce(
      (sum, key) => sum + scores[key] * IDEA_SCORE_WEIGHTS[key],
      0,
    ),
  );
  return { ...scores, total };
}

const COMMON_WORDS = new Set(
  "about after against and are because been before being between but can could does every for from has have here how into its just like more most not only our over should than that the their them then there these they this those through what when where which while who why will with without would you your risk security cyber".split(
    " ",
  ),
);

function searchTerms(text: string): string[] {
  const words = text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2 && !COMMON_WORDS.has(word));
  return [...new Set(words.map((word) => (word.length > 4 ? word.replace(/s$/, "") : word)))];
}

/** How well a stored story fits a topic someone typed. Zero means too weak to use. */
export function topicMatchScore(query: string, title: string, body: string): number {
  const terms = searchTerms(query);
  if (!terms.length) return 0;
  const heading = title.toLowerCase();
  const text = body.toLowerCase();
  const inTitle = terms.filter((term) => heading.includes(term)).length;
  const anywhere = terms.filter((term) => heading.includes(term) || text.includes(term)).length;
  if (anywhere < Math.min(2, terms.length) || anywhere / terms.length < 0.3) return 0;
  return inTitle * 2 + anywhere;
}

export function overlapScore(query: string, text: string): number {
  return jaccard(query, text);
}
