import { z } from "zod";

function coerceLooseString(value: unknown): unknown {
  if (typeof value === "string") return value;
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === "string") return item.trim();
        if (typeof item === "boolean" || typeof item === "number") return String(item);
        if (item == null) return "";
        return JSON.stringify(item);
      })
      .filter(Boolean)
      .join("\n");
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["text", "note", "notes", "summary", "reason", "value", "description"]) {
      if (typeof record[key] === "string" && record[key].trim()) return record[key];
    }
    return JSON.stringify(value);
  }
  return value;
}

const looseString = z.preprocess(coerceLooseString, z.string());

const looseBoolean = z.preprocess((value) => {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "yes", "1", "passed"].includes(normalized)) return true;
    if (["false", "no", "0", "failed"].includes(normalized)) return false;
  }
  return value;
}, z.boolean());

const looseNumber = z.preprocess((value) => {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return value;
}, z.number());

/** Models sometimes return {claim, reason} where a sentence was asked for. Keep the words, not "[object Object]". */
function listItemText(item: unknown): string {
  if (item == null) return "";
  if (typeof item !== "object") return String(item).trim();
  return Object.values(item)
    .filter((part) => typeof part === "string" || typeof part === "number")
    .map((part) => String(part).trim())
    .filter(Boolean)
    .join(": ");
}

const stringList = z.preprocess((value) => {
  if (Array.isArray(value)) {
    return value.map(listItemText).filter(Boolean);
  }
  if (typeof value === "boolean" || typeof value === "number") {
    return [String(value)];
  }
  if (typeof value === "string") {
    const parts = value
      .split(/\n+|•|(?:^|\n)\s*[-*]\s+/)
      .map((item) => item.replace(/^[-*]\s*/, "").trim())
      .filter(Boolean);
    return parts.length > 0 ? parts : value.trim() ? [value.trim()] : [];
  }
  return value;
}, z.array(z.string()));

/** Optional text. Models often send null for a field they left out. */
const optionalString = z.preprocess((value) => (value == null ? "" : coerceLooseString(value)), z.string());
const optionalList = z.preprocess((value) => (value == null ? [] : value), stringList);

export const assignmentOutputSchema = z.object({
  assignmentTitle: looseString,
  description: looseString,
  pillarKey: looseString,
  discussionQuestion: optionalString,
  whyItMatters: optionalString,
  /** Refs of the candidate sources this assignment rests on. */
  sourceRefs: optionalList,
  kind: optionalString,
});

export const researchOutputSchema = z.object({
  findings: z.array(
    z.object({
      claim: looseString,
      source: looseString,
      excerpt: looseString.default(""),
    }),
  ),
  summary: looseString,
  unansweredQuestions: stringList.default([]),
});

export const verificationOutputSchema = z.object({
  verified: looseBoolean,
  confirmedFacts: z.array(
    z.union([
      z.object({ fact: looseString, sources: stringList.default([]) }),
      looseString.transform((fact) => ({ fact, sources: [] as string[] })),
    ]),
  ),
  speculativeClaims: stringList.default([]),
  conflicts: stringList.default([]),
  excludedClaims: stringList.default([]),
  evidenceNotes: looseString,
});

export const riskOutputSchema = z.object({
  mechanism: looseString,
  whyItMatters: looseString,
  businessImpact: optionalString,
  risks: optionalString,
  opportunities: optionalString,
  tradeOffs: optionalString,
  implementationChallenges: optionalString,
  keyInsight: optionalString,
  recommendedPractices: optionalList,
});

export const strategyOutputSchema = z.object({
  chosenHookUnsupported: looseBoolean.optional().catch(false),
  audience: optionalString,
  angle: looseString,
  format: optionalString,
  openingStyle: optionalString,
  closingStyle: optionalString,
  discussionQuestion: optionalString,
  hook: optionalString,
  exampleScenario: optionalString,
  takeaway: optionalString,
  requiredRegions: optionalList,
});

export const topicIdeasOutputSchema = z.object({
  ideas: z
    .array(
      z.object({
        title: looseString,
        description: looseString,
        hook: looseString,
        audience: looseString,
        pillarKey: looseString,
        discussionQuestion: optionalString,
        hookStrength: looseNumber,
        discussionPotential: looseNumber,
        audienceRelevance: looseNumber,
        leadPotential: looseNumber,
        originality: looseNumber,
        reason: looseString.default(""),
      }),
    )
    .min(3),
});

export const writerOutputSchema = z.object({
  // The post itself must be real text. Coercing an object here would publish JSON.
  content: z.string().trim().min(1),
  hashtags: optionalList,
});

export const factCheckOutputSchema = z.object({
  passed: looseBoolean,
  issues: stringList.default([]),
  unsupportedClaims: stringList.default([]),
  correctedNotes: looseString.default(""),
});

export const safetyOutputSchema = z.object({
  passed: looseBoolean,
  issues: stringList.default([]),
  requiredEdits: stringList.default([]),
});

export const qualityOutputSchema = z.object({
  factualAccuracy: looseNumber,
  depth: looseNumber,
  timeliness: looseNumber,
  engagement: looseNumber,
  originality: looseNumber,
  clarity: looseNumber,
  sourceQuality: looseNumber,
  writingScore: z.preprocess(
    (value) => (value === undefined || value === null || value === "" ? 0 : coerceLooseString(value)),
    z.coerce.number().catch(0),
  ),
  grammarIssues: stringList.default([]),
  writingIssues: stringList.default([]),
  editorialIssues: optionalList,
  duplicateOfEarlier: z.preprocess((value) => value ?? false, looseBoolean).catch(false),
  notes: looseString.default(""),
});
