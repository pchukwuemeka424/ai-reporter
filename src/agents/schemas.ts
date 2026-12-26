import { z } from "zod";

export const researchOutputSchema = z.object({
  findings: z.array(
    z.object({
      claim: z.string(),
      source: z.string(),
      excerpt: z.string().default(""),
    }),
  ),
  summary: z.string(),
  unansweredQuestions: z.array(z.string()).default([]),
});

export const verificationOutputSchema = z.object({
  verified: z.boolean(),
  confirmedFacts: z.array(
    z.union([
      z.object({ fact: z.string(), sources: z.array(z.string()).default([]) }),
      z.string().transform((fact) => ({ fact, sources: [] as string[] })),
    ]),
  ),
  speculativeClaims: z.array(z.string()).default([]),
  conflicts: z.array(z.string()).default([]),
  excludedClaims: z.array(z.string()).default([]),
  evidenceNotes: z.string(),
});

export const riskOutputSchema = z.object({
  technicalImpact: z.string(),
  businessImpact: z.string(),
  privacyImpact: z.string(),
  organisationalRisk: z.string(),
  consequences: z.string(),
  prevention: z.array(z.string()),
  mitigation: z.array(z.string()),
  recommendedPractices: z.array(z.string()),
  plainLanguageExplanation: z.string(),
});

export const strategyOutputSchema = z.object({
  audience: z.string(),
  angle: z.string(),
  timeliness: z.string(),
  engagementOpportunity: z.string(),
  originality: z.string(),
  facebookSuitability: z.string(),
  linkedinSuitability: z.string(),
  discussionQuestion: z.string(),
});

export const writerOutputSchema = z.object({
  content: z.string(),
  hashtags: z.array(z.string()),
  hook: z.string(),
});

export const factCheckOutputSchema = z.object({
  passed: z.boolean(),
  issues: z.array(z.string()).default([]),
  unsupportedClaims: z.array(z.string()).default([]),
  correctedNotes: z.string().default(""),
});

export const safetyOutputSchema = z.object({
  passed: z.boolean(),
  issues: z.array(z.string()).default([]),
  requiredEdits: z.array(z.string()).default([]),
});

export const qualityOutputSchema = z.object({
  factualAccuracy: z.number(),
  timeliness: z.number(),
  engagement: z.number(),
  originality: z.number(),
  clarity: z.number(),
  sourceQuality: z.number(),
  notes: z.string().default(""),
});
