import { QUALITY_WEIGHTS } from "@/config/defaults";
import { MIN_WRITING_SCORE } from "@/lib/content/editorial";
import { hasDashPunctuation } from "@/lib/content/humanise";
import type { QualityScores } from "@/types";

/** One line of reasons, for the person reviewing and for the writer's next attempt. */
export function reviewNotes(input: {
  fact: { issues: string[]; unsupportedClaims: string[]; correctedNotes: string };
  safety: { issues: string[]; requiredEdits: string[] };
  quality: string;
  structure: string[];
}): string {
  const { fact, safety, quality, structure } = input;
  const parts = [...fact.issues, ...fact.unsupportedClaims, fact.correctedNotes, ...safety.issues, ...safety.requiredEdits, ...structure, quality];
  return [...new Set(parts.map((part) => part.trim()).filter(Boolean))].join(" | ");
}

export function computeQualityTotal(
  scores: Pick<QualityScores, "factualAccuracy" | "timeliness" | "engagement" | "originality" | "clarity" | "sourceQuality">,
): number {
  return Math.round(
    scores.factualAccuracy * QUALITY_WEIGHTS.factualAccuracy +
      scores.timeliness * QUALITY_WEIGHTS.timeliness +
      scores.engagement * QUALITY_WEIGHTS.engagement +
      scores.originality * QUALITY_WEIGHTS.originality +
      scores.clarity * QUALITY_WEIGHTS.clarity +
      scores.sourceQuality * QUALITY_WEIGHTS.sourceQuality,
  );
}

export function writingPassed(quality: Pick<QualityScores, "writingScore" | "grammarIssues"> | null | undefined): boolean {
  return (
    typeof quality?.writingScore === "number" &&
    quality.writingScore >= MIN_WRITING_SCORE &&
    (quality.grammarIssues?.length ?? 0) === 0
  );
}

export function canSubmitForApproval(input: {
  factCheckPassed: boolean;
  safetyPassed: boolean;
  qualityTotal: number;
  minimumScore: number;
  writingPassed?: boolean;
}): boolean {
  return (
    input.factCheckPassed &&
    input.safetyPassed &&
    input.qualityTotal >= input.minimumScore &&
    input.writingPassed !== false
  );
}

const REQUIRED_MARKERS = {
  facebook: ["?"],
  linkedin: ["?"],
};

const FILLER =
  /\b(in today's (?:\S+ ){0,2}(?:world|age|era|landscape)|in an era (?:of|where)|delv(?:e|es|ing) into|as an ai|it(?:'s| is) important to note|game[- ]changer|ever[- ](?:evolving|changing)|let that sink in|buckle up|here's the kicker|unlock the power|navigat(?:e|ing) the complexit(?:y|ies))\b/i;
/** "It's not just X, it's Y" and its close relatives. */
const NOT_JUST =
  /\b(?:(?:it|this|that)(?:'s| is) not|(?:it|this|that) isn't) (?:just|only|merely|about)\b[^!?\n]{1,90}?[,;.]\s*(?:it|this|that)(?:'s| is)\b/i;
const ENGAGEMENT_BAIT = /\b(?:comment|type|drop) ["'\u201c]?(?:yes|me|info|link)\b|\btag (?:a friend|someone)\b|\blike and share\b/i;
const MAX_OPENING_WORDS = 25;
const NEWS_RECAP = /\b(cve-\d{4}-\d+|cisa adds|nvd published|patch immediately)\b/i;
/** Posts stay place-neutral. Links are checked separately and may contain a country code. */
const COUNTRY_NAME =
  /\b(?:United Kingdom|Great Britain|Northern Ireland|United States|South Africa|United Arab Emirates|U\.K\.|U\.S\.A?\.?|UK|USA|Britain|England|Scotland|Wales|Ireland|Canada|Australia|Nigeria|India|Germany)\b/i;
const NAMED_BODY =
  /\b(?:NCSC|ICO|OWASP|NIST|CISA|ENISA|Europol|Interpol|FBI|NHS|Information Commissioner(?:'s Office)?|National Cyber Security Centre)\b/i;

function openingSentence(content: string): string {
  return content.trim().split(/\n|(?<=[.!?])\s/)[0] ?? "";
}

/** Links written in free text, such as a client's call to action. */
export function linksIn(text: string): string[] {
  return text.match(/https?:\/\/\S+/gi) ?? [];
}

const normaliseUrl = (url: string) => url.replace(/[).,;:!?\]"'*]+$/, "").replace(/\/$/, "").toLowerCase();

/** Links in a post that are not among its verified sources. */
export function findUnknownLinks(content: string, allowedUrls: string[]): string[] {
  const allowed = new Set(allowedUrls.map(normaliseUrl));
  const links = linksIn(content).map(normaliseUrl);
  return [...new Set(links)].filter((link) => !allowed.has(link));
}

export function validatePublicationStructure(
  platform: "facebook" | "linkedin",
  content: string,
  allowedUrls?: string[],
  rules?: { bannedPhrases?: string[]; minLength?: number; maxLength?: number },
): string[] {
  const issues: string[] = [];
  const min = rules?.minLength ?? 280;
  const max = rules?.maxLength ?? 5000;
  if (content.trim().length < min) issues.push("Post is too short");
  if (content.trim().length > max) issues.push("Post is too long");
  if (!REQUIRED_MARKERS[platform].every((marker) => content.includes(marker))) {
    issues.push("A discussion question is missing");
  }
  const plain = content.replace(/\u2019/g, "'");
  if (FILLER.test(plain) || NOT_JUST.test(plain)) issues.push("Generic AI phrasing detected");
  if (ENGAGEMENT_BAIT.test(plain)) issues.push("Engagement bait detected. Ask a real question instead");
  if (hasDashPunctuation(content)) issues.push("Dashes used as punctuation. Use full stops or commas");
  if (openingSentence(content).split(/\s+/).length > MAX_OPENING_WORDS) {
    issues.push("Opening sentence is too long to work as a hook");
  }
  if (NEWS_RECAP.test(content)) issues.push("News-recap or CVE copy detected");
  const withoutLinks = content.replace(/https?:\/\/\S+/gi, "");
  if (COUNTRY_NAME.test(withoutLinks)) issues.push("Country names are not allowed in a post");
  if (NAMED_BODY.test(withoutLinks) || /(?:ncsc\.gov|ico\.org|owasp\.org|nist\.gov|cisa\.gov)/i.test(content)) {
    issues.push("Named organisations are not allowed in a post");
  }
  const hashtags = content.match(/#[\w-]+/g) ?? [];
  if (hashtags.length > 4) issues.push("Too many hashtags");
  const banned = (rules?.bannedPhrases ?? []).filter((phrase) => phrase.trim());
  const hit = banned.find((phrase) => content.toLowerCase().includes(phrase.toLowerCase()));
  if (hit) issues.push(`Banned phrase used: ${hit}`);
  if (allowedUrls) {
    const unknown = findUnknownLinks(content, allowedUrls);
    if (unknown.length) issues.push(`Links that are not verified sources: ${unknown.join(", ")}`);
  }
  return issues;
}
