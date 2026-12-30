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

/** Signals for each category, used to place and filter evidence for daily posts. */
const CATEGORY_SIGNALS: Array<[string, RegExp]> = [
  ["dlp-data-protection", /\b(data loss prevention|dlp|exfiltrat\w*|insider (?:threat|risk)s?|data classification|data leakage)\b/i],
  ["llm-model-security", /\b(prompt injection|model poisoning|data poisoning|llm security|model weights|excessive agency|llm (?:vulnerabilit\w*|attacks?|risks?)|guardrails?)\b/i],
  ["ai-governance-responsible-ai", /\b(ai governance|responsible ai|ai ethics|ai oversight|ai accountability|ai transparency|trustworthy ai|ai regulation|ai policy|algorithmic (?:bias|accountability))\b/i],
  ["ai-adoption-implementation", /\b(ai adoption|enterprise ai|ai (?:pilots?|deployment|implementation|strategy|roi|use cases?)|mlops|llmops|hallucinations?|retrieval[- ]augmented)\b/i],
  ["deepfake-image-ai", /\b(deepfakes?|synthetic media|content credentials|c2pa|manipulated (?:images?|video))\b/i],
  ["schools-and-children", /\b(children|child|kids|teens?|teenagers?|schools?|pupils?|parental|grooming|cyberbullying|minors)\b/i],
  ["ai-agents-everyday", /\b(ai agents?|agentic|mcp|model context protocol|copilots?|ai assistants?)\b/i],
  ["uncensored-ai-phishing", /\b(phish\w*|uncensored|jailbr\w*|social engineering|business email compromise|smishing|vishing)\b/i],
  ["ai-attacker-tradecraft", /\b(voice clon\w*|cloned voices?|impersonat\w*|ai[- ](?:powered|assisted|generated|driven) (?:attacks?|scams?|fraud|malware)|scams?|fraud)\b/i],
  ["business-ai-risk", /\b(shadow ai|ai risks?|confidential (?:data|files|information))\b/i],
  ["emerging-tech-risks", /\b(quantum|post-quantum|facial recognition|biometric\w*|internet of things|iot|wearables?|brain[- ]computer|autonomous (?:systems|vehicles))\b/i],
  ["cyber-threats-vulnerabilities", /\b(cve-\d{4}-\d+|vulnerabilit(?:y|ies)|zero[- ]day|ransomware|malware|exploit\w*|botnet|infostealer|backdoor|threat actors?|apt\d*|supply chain attack|data breach|cyber ?attack)\b/i],
  ["data-protection-privacy", /\b(privacy|data protection|personal data|surveillance|tracking|consent|encryption|data minimi[sz]ation)\b/i],
  ["cybersecurity-practice", /\b(cyber ?security|zero trust|authentication|mfa|multi-?factor|incident response|access control|identity|backups?|security operations|soc|threat intelligence|resilience)\b/i],
  ["digital-transformation", /\b(digital transformation|moderni[sz]ation|legacy systems?|technical debt|cloud migration|microservices|replatform\w*|automation)\b/i],
  ["business-technology-innovation", /\b(cios?|ctos?|it (?:strategy|governance|spending|leaders?)|vendor lock-in|third[- ]party risk|procurement|innovation|observability|platform engineering|saas)\b/i],
  ["everyday-technology", /\b(passkeys?|password managers?|passwords?|vpns?|smartphones?|wi-?fi|cookies|accessibility|smart home|browsers?|apps?)\b/i],
];

const OFF_TOPIC = /\b(webinar|sponsored|giveaway|coupon|discount code|best deals?|black friday|cyber monday|hiring|job openings?|podcast|webcast|press release|earnings call|stock price)\b/i;

/** The category a story fits best, or null when none of the signals match. */
export function classifyStory(title: string, summary = "", allowed?: readonly string[]): string | null {
  const open = (key: string) => !allowed || allowed.includes(key);
  if (isVibeCodingStory(title, summary) && open("vibe-coding-security")) return "vibe-coding-security";
  const body = summary.slice(0, 1200);
  let best: string | null = null;
  let bestScore = 0;
  for (const [key, signal] of CATEGORY_SIGNALS) {
    if (!open(key)) continue;
    const all = new RegExp(signal.source, "gi");
    const score = (signal.test(title) ? 3 : 0) + Math.min(3, new Set((body.match(all) ?? []).map((hit) => hit.toLowerCase())).size);
    if (score > bestScore) {
      best = key;
      bestScore = score;
    }
  }
  return bestScore >= 2 ? best : null;
}

/** Broader selection for daily posts. The newsletter keeps using isDeskEvidence. */
export function isPostEvidence(title: string, summary = ""): boolean {
  if (OFF_TOPIC.test(title)) return false;
  return isDeskEvidence(title, summary) || classifyStory(title, summary) !== null;
}

export function scorePostCandidate(item: IntelligenceItem, previousTitles: string[], now = new Date()): TopicScoreBreakdown {
  const base = scoreTopicCandidate(item, previousTitles, now);
  const relevance = Math.max(base.relevance, classifyStory(item.title, "") ? 80 : 60);
  const significance = item.reliability === "official" || item.reliability === "primary" ? 80 : item.reliability === "reputable" ? 68 : 45;
  const audienceInterest = Math.round((relevance + significance) / 2);
  const scores = { ...base, relevance, significance, audienceInterest };
  const total = Math.round(
    (Object.keys(TOPIC_SCORE_WEIGHTS) as Array<keyof typeof TOPIC_SCORE_WEIGHTS>).reduce(
      (sum, key) => sum + scores[key] * TOPIC_SCORE_WEIGHTS[key],
      0,
    ),
  );
  return { ...scores, total };
}
