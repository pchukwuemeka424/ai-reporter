import { QUALITY_WEIGHTS } from "@/config/defaults";
import { MIN_DEPTH_SCORE, MIN_WRITING_SCORE } from "@/lib/content/editorial";
import { MAX_POST_LENGTH } from "@/lib/content/post-state";
import { unexpectedRegions } from "@/lib/content/regions";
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

type ScoredKey = keyof typeof QUALITY_WEIGHTS;

export function computeQualityTotal(scores: Pick<QualityScores, Exclude<ScoredKey, "depth">> & { depth?: number }): number {
  // Scores recorded without depth are weighted over the criteria they have.
  const keys = (Object.keys(QUALITY_WEIGHTS) as ScoredKey[]).filter((key) => typeof scores[key] === "number");
  const weight = keys.reduce((sum, key) => sum + QUALITY_WEIGHTS[key], 0);
  const total = keys.reduce((sum, key) => sum + (scores[key] ?? 0) * QUALITY_WEIGHTS[key], 0);
  return weight ? Math.round(total / weight) : 0;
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
  depth?: number;
}): boolean {
  return (
    (input.depth === undefined || input.depth >= MIN_DEPTH_SCORE) &&
    input.factCheckPassed &&
    input.safetyPassed &&
    input.qualityTotal >= input.minimumScore &&
    input.writingPassed !== false
  );
}

/** Families of stock phrasing. Each pattern covers the listed example and its close variants. */
const GENERIC_PHRASES: RegExp[] = [
  /(?:^|[.!?:]\s+|\n)\s*(?:now,? |just |so,? )?(?:imagine|picture (?:this|yourself|a|an|the|your)|envision|visuali[sz]e (?:this|a))\b/i,
  /\bimagine (?:a|an|the|if|that|this|yourself|waking|receiving)\b/i,
  /\bpicture (?:this|yourself)\b/i,
  /\bin (?:this|our|an?) (?:[\w-]+,? ){0,2}(?:digital|connected|interconnected|hyperconnected|modern|dynamic|data-driven|ai-driven|tech-driven|online|increasingly [\w-]+) (?:world|age|era|landscape)\b/i,
  /\bin today's\b/i,
  /(?:^|\n)\s*in (?:an?|this|the) (?:[\w-]+ )?(?:era|age) (?:of|where|when)\b/i,
  /\b(?:fast|rapidly)[- ](?:paced|evolving|changing|moving) (?:[\w-]+ )?(?:world|landscape|environment|era|age)\b/i,
  /\bever[- ](?:evolving|changing|growing|expanding|shifting)\b/i,
  /\b(?:digital|cyber|cybersecurity|technological|technology|threat|ai|business|modern) landscape\b/i,
  /\bthe future (?:is|has) (?:already )?(?:here|now|arrived)\b/i,
  /\b(?:let's|let us) (?:dive|delve|jump|unpack|explore|break (?:it|this) down|talk about)\b/i,
  /\b(?:delve|delves|delving)\b|\bdive (?:in|deeper)\b/i,
  /\b(?:a )?deep[- ]dive\b/i,
  /\bunlock(?:s|ing)? (?:the |your |its |their )?(?:full |true |hidden )?(?:power|potential|value|secrets?)\b/i,
  /\b(?:unleash(?:es|ing)?|harness(?:es|ing)?) the (?:full |true )?power\b/i,
  /\bgame[- ]?chang(?:er|ers|ing)\b/i,
  /\b(?:it(?:'s| is)|it remains) (?:also )?(?:important|crucial|essential|vital|critical|worth|imperative|key) (?:to )?(?:note|noting|remember|remembering|mention|mentioning|recogni[sz]e|bear in mind|keep in mind)\b/i,
  /\b(?:it is|it's) worth (?:noting|remembering|mentioning)\b/i,
  /\bat the end of the day\b/i,
  /\b(?:not|isn't|no longer) (?:a )?(?:question|matter) of (?:if|whether)\b/i,
  /\bthe question is(?:n't| not| no longer) (?:if|whether)\b/i,
  /\bnot (?:if|whether),? but when\b/i,
  /\bembrac(?:e|ing) (?:the future|the change|change|innovation|the (?:ai )?revolution|the possibilities)\b/i,
  /\b(?:possibilities|opportunities|potential) (?:are|is) (?:endless|limitless|infinite|boundless)\b/i,
  /\bhere(?:'s| is) (?:what you need to know|the thing|the kicker|the catch|the deal|the truth|why (?:it|this|that) matters|what that means)\b/i,
  /\b(?:everything|what) you need to know\b/i,
  /\blet that sink in\b/i,
  /(?:^|[.!?:]\s+|\n)\s*(?:just |now |so,? )?(?:think about (?:it|that)|read that again|stop and think)\s*[.!]/i,
  /\b(?:in conclusion|to conclude|in summary|to sum up|to summari[sz]e|all in all|the bottom line|bottom line:|the takeaway\?|key takeaways?:)/i,
  /\b(?:stay|staying|keep|keeping|get|getting|remain) (?:ahead of|on top of) the (?:curve|game|pack)\b/i,
  /\bahead of the curve\b/i,
  /\b(?:as an ai|buckle up|did you know|fun fact|spoiler alert|hot take|unpopular opinion|pro tip|food for thought|wake[- ]up call|double[- ]edged sword|paradigm shift|secret sauce|perfect storm|brave new world|new frontier|cutting[- ]edge|revolutioni[sz](?:e|es|ing)|supercharg(?:e|es|ing)|tapestry|testament to|realm of|treasure trove|plethora)\b/i,
  /\bnavigat(?:e|es|ing) the (?:[\w-]+ )?(?:complexit(?:y|ies)|challenges|landscape|world|maze|waters|intricacies)\b/i,
  /\b(?:more|never been more) (?:important|critical|crucial) than ever\b/i,
  /\b(?:now|matters?) more than ever\b/i,
  /\bthe (?:result|catch|kicker|twist|problem|reality|truth|answer|upshot|lesson|takeaway)\?/i,
  /(?:^|\n)\s*(?:thoughts|agree|agreed|your thoughts|what are your thoughts|what do you think)\?\s*$/i,
  /\b(?:i'd|i would) love to (?:hear|know)\b/i,
  /\b(?:share|drop|leave) (?:your|a) (?:thoughts|comment|comments|views)\b/i,
  /\blet me know (?:in the comments|your thoughts|what you think)\b/i,
  /(?:^|[.!?]\s+|\n)\s*(?:have you ever wondered|what if i told you|are you ready|gone are the days|the days of [^.\n]{1,60} are (?:over|gone|numbered))\b/i,
  /\b(?:i'm|i am|we're|we are) (?:thrilled|excited|delighted) to\b/i,
  /\b(?:it's|it is) no secret\b/i,
  /\b(?:plays?|playing) an? (?:crucial|pivotal|vital|key|critical) role\b/i,

];
/** "It's not just X, it's Y" and its close relatives. */
const NOT_JUST =
  /\b(?:(?:it|this|that)(?:'s| is) not|(?:it|this|that) isn't) (?:just|only|merely|about)\b[^!?\n]{1,90}?[,;.:]\s*(?:it|this|that)(?:'s| is)\b/i;
const ENGAGEMENT_BAIT = /\b(?:comment|type|drop) ["'\u201c]?(?:yes|me|info|link)\b|\btag (?:a friend|someone|a colleague)\b|\b(?:like|repost|follow) (?:and|for) (?:share|more)\b|\bagree\?\s*$/im;
const MAX_OPENING_WORDS = 40;
const MAX_BULLETS = 5;
const PLACEHOLDER =
  /\[(?:insert|your|company|name|client|link|url|placeholder|todo|tbd|source|citation|x+)[^\]]*\]|\{\{[^}]*\}\}|\[object Object\]|\blorem ipsum\b|^\s*(?:here(?:'s| is) (?:a|an|the|your) (?:draft|post|revised)|sure[,!]|certainly[,!]|as requested)/i;
const TODO_MARKER = /\b(?:TODO|TBD|PLACEHOLDER)\b/;
const HEADING = /^\s*(?:#{1,6}\s|\*\*[^*\n]+\*\*\s*:?\s*$|(?:introduction|conclusion|summary|overview|key takeaways|why it matters|the problem|the solution|final thoughts|title|hook)\s*:?\s*$)/im;
const MARKDOWN = /\*\*[^*\n]+\*\*|__[^_\n]+__|```|\[[^\]\n]+\]\(https?:/;
const EMOJI = /\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]/u;
const BULLET = /^\s*(?:[•▪◦●\-*]|\d{1,2}[.)])\s+/;

/** The first stock phrase found, so the writer knows what to remove. */
export function findGenericPhrase(content: string): string | null {
  const plain = content.replace(/[\u2018\u2019]/g, "'");
  for (const pattern of [...GENERIC_PHRASES, NOT_JUST]) {
    const match = plain.match(pattern);
    if (match) return match[0].replace(/^[.!?:\s]+/, "").trim();
  }
  return null;
}

const STATISTIC = /\b\d+(?:[.,]\d+)?\s?(?:%|percent\b|per cent\b)|\b\d+(?:[.,]\d+)?\s?(?:million|billion|trillion)\b/gi;
const CVE = /\bCVE-\d{4}-\d{4,7}\b/gi;

function statisticKey(value: string): string {
  return value.toLowerCase().replace(/\s/g, "").replace(/percent/, "%");
}

/** CVE identifiers and statistics in the text that the evidence does not contain. */
export function unsupportedFigures(content: string, evidence: string): string[] {
  const known = evidence.toLowerCase();
  const knownStats = new Set((evidence.match(STATISTIC) ?? []).map(statisticKey));
  const cves = (content.match(CVE) ?? []).filter((id) => !known.includes(id.toLowerCase()));
  const stats = (content.match(STATISTIC) ?? []).filter((value) => !knownStats.has(statisticKey(value)));
  return [...new Set([...cves, ...stats])];
}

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

export interface StructureRules {
  bannedPhrases?: string[];
  minLength?: number;
  maxLength?: number;
  allowedRegions?: string[];
  /** Facts and source text. When given, every CVE and statistic must appear in it. */
  evidence?: string;
  /** The client's own call to action is exempt from wording checks. */
  callToAction?: string;
}

export function validatePublicationStructure(content: string, allowedUrls?: string[], rules?: StructureRules): string[] {
  if (typeof content !== "string" || !content.trim()) return ["Post is empty"];
  const issues: string[] = [];
  const text = content.trim();
  const min = rules?.minLength ?? 280;
  const max = Math.min(rules?.maxLength ?? MAX_POST_LENGTH, MAX_POST_LENGTH);
  if (text.length < min) issues.push("Post is too short");
  if (text.length > max) issues.push(`Post is too long (${text.length} characters, limit ${max})`);
  if (/^[[{]/.test(text) || /"(?:content|editedContent|hashtags)"\s*:/.test(text)) issues.push("Post contains raw model output");
  if (PLACEHOLDER.test(text) || TODO_MARKER.test(text)) issues.push("Post contains placeholder or assistant text");

  const ending = text.replace(/(?:\s+#[\w-]+)+$/, "").trim();
  if (/(?:\.\.\.|…)$/.test(ending) || (!/[.!?"'”’)]$/.test(ending) && !/https?:\/\/\S+$/.test(ending))) {
    issues.push("Post appears incomplete or cut off");
  }

  const cta = rules?.callToAction?.trim();
  const body = cta ? text.split(cta).join(" ") : text;
  const plain = body.replace(/[\u2018\u2019]/g, "'");
  const phrase = findGenericPhrase(plain);
  if (phrase) issues.push(`Generic AI phrasing detected: "${phrase}"`);
  if (ENGAGEMENT_BAIT.test(plain)) issues.push("Engagement bait detected. Ask a real question instead");
  if (hasDashPunctuation(body)) issues.push("Dashes used as punctuation. Use full stops or commas");
  if (openingSentence(text).split(/\s+/).length > MAX_OPENING_WORDS) issues.push("Opening sentence is too long");
  if (EMOJI.test(body.replace(/[©®™]/g, ""))) issues.push("Remove emojis");
  if (HEADING.test(body) || MARKDOWN.test(body)) issues.push("Remove headings and markdown formatting");
  if (body.split("\n").filter((line) => BULLET.test(line)).length > MAX_BULLETS) {
    issues.push("Too many bullet points. Write in prose");
  }

  const regions = unexpectedRegions(body, rules?.allowedRegions);
  if (regions.length) {
    issues.push(`Unnecessary country-specific reference: ${regions.map((item) => item.term).join(", ")}`);
  }
  if (rules?.evidence !== undefined) {
    const figures = unsupportedFigures(body, rules.evidence);
    if (figures.length) issues.push(`Figures or CVE identifiers not found in the evidence: ${figures.join(", ")}`);
  }

  const hashtags = text.match(/(?:^|\s)#[\p{L}][\w-]*/gu) ?? [];
  if (hashtags.length > 4) issues.push("Too many hashtags");
  const banned = (rules?.bannedPhrases ?? []).filter((item) => item.trim());
  const hit = banned.find((item) => text.toLowerCase().includes(item.toLowerCase()));
  if (hit) issues.push(`Banned phrase used: ${hit}`);
  if (allowedUrls) {
    const unknown = findUnknownLinks(text, allowedUrls);
    if (unknown.length) issues.push(`Links that are not verified sources: ${unknown.join(", ")}`);
  }
  return issues;
}
