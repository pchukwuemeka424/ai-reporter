import { QUALITY_WEIGHTS } from "@/config/defaults";
import type { QualityScores } from "@/types";

export function computeQualityTotal(scores: Omit<QualityScores, "total">): number {
  return Math.round(
    scores.factualAccuracy * QUALITY_WEIGHTS.factualAccuracy +
      scores.timeliness * QUALITY_WEIGHTS.timeliness +
      scores.engagement * QUALITY_WEIGHTS.engagement +
      scores.originality * QUALITY_WEIGHTS.originality +
      scores.clarity * QUALITY_WEIGHTS.clarity +
      scores.sourceQuality * QUALITY_WEIGHTS.sourceQuality,
  );
}

export function canSubmitForApproval(input: {
  factCheckPassed: boolean;
  safetyPassed: boolean;
  qualityTotal: number;
  minimumScore: number;
}): boolean {
  return input.factCheckPassed && input.safetyPassed && input.qualityTotal >= input.minimumScore;
}

const REQUIRED_MARKERS = {
  facebook: ["?"],
  linkedin: ["?"],
};

const normaliseUrl = (url: string) => url.replace(/[).,;:!?\]"'*]+$/, "").replace(/\/$/, "").toLowerCase();

/** Links in a post that are not among its verified sources. */
export function findUnknownLinks(content: string, allowedUrls: string[]): string[] {
  const allowed = new Set(allowedUrls.map(normaliseUrl));
  const links = (content.match(/https?:\/\/\S+/gi) ?? []).map(normaliseUrl);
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
  if (!content.includes("#")) issues.push("Hashtags are missing");
  if (!REQUIRED_MARKERS[platform].every((marker) => content.includes(marker))) {
    issues.push("A discussion question is missing");
  }
  if (/\b(in today's digital landscape|delve into|as an ai)\b/i.test(content)) {
    issues.push("Generic AI phrasing detected");
  }
  const banned = (rules?.bannedPhrases ?? []).filter((phrase) => phrase.trim());
  const hit = banned.find((phrase) => content.toLowerCase().includes(phrase.toLowerCase()));
  if (hit) issues.push(`Banned phrase used: ${hit}`);
  if (allowedUrls) {
    const unknown = findUnknownLinks(content, allowedUrls);
    if (unknown.length) issues.push(`Links that are not verified sources: ${unknown.join(", ")}`);
  }
  return issues;
}
