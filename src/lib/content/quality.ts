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

export function validatePublicationStructure(platform: "facebook" | "linkedin", content: string): string[] {
  const issues: string[] = [];
  if (content.trim().length < 280) issues.push("Post is too short");
  if (content.trim().length > 5000) issues.push("Post is too long");
  if (!content.includes("#")) issues.push("Hashtags are missing");
  if (!REQUIRED_MARKERS[platform].every((marker) => content.includes(marker))) {
    issues.push("A discussion question is missing");
  }
  if (/\b(in today's digital landscape|delve into|as an ai)\b/i.test(content)) {
    issues.push("Generic AI phrasing detected");
  }
  return issues;
}
