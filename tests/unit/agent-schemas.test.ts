import { describe, expect, it } from "vitest";
import {
  factCheckOutputSchema,
  qualityOutputSchema,
  strategyOutputSchema,
  verificationOutputSchema,
  writerOutputSchema,
} from "@/agents/schemas";

describe("agent output schemas", () => {
  it("accepts a plan without a question or example", () => {
    const parsed = strategyOutputSchema.parse({
      audience: "School leaders",
      angle: "Ask who is accountable",
      takeaway: ["Name an owner", "Review it"],
      discussionQuestion: null,
      exampleScenario: null,
    });

    expect(parsed.hook).toBe("");
    expect(parsed.exampleScenario).toBe("");
    expect(parsed.discussionQuestion).toBe("");
    expect(parsed.requiredRegions).toEqual([]);
    expect(parsed.takeaway).toContain("Name an owner");
  });

  it("requires the writer to return real text", () => {
    expect(writerOutputSchema.safeParse({ content: { body: "text" } }).success).toBe(false);
    expect(writerOutputSchema.safeParse({ content: "   " }).success).toBe(false);
  });

  it("keeps the words when list items arrive as objects", () => {
    const parsed = factCheckOutputSchema.parse({
      passed: false,
      issues: [{ claim: "Attackers often target these sites", reason: "No evidence" }, {}, null],
      unsupportedClaims: [],
    });
    expect(parsed.issues).toEqual(["Attackers often target these sites: No evidence"]);
  });

  it("coerces string booleans and numeric scores from later review agents", () => {
    expect(
      factCheckOutputSchema.parse({
        passed: "true",
        issues: "",
        unsupportedClaims: [],
        correctedNotes: ["Keep the source line"],
      }).passed,
    ).toBe(true);

    expect(
      verificationOutputSchema.parse({
        verified: "yes",
        confirmedFacts: ["A school blocked a fake login page"],
        speculativeClaims: "None",
        conflicts: [],
        excludedClaims: [],
        evidenceNotes: true,
      }).verified,
    ).toBe(true);

    const quality = qualityOutputSchema.parse({
      factualAccuracy: "88",
      depth: "82",
      timeliness: 80,
      engagement: "79",
      originality: 84,
      clarity: 90,
      sourceQuality: "86",
      notes: true,
    });
    expect(quality.factualAccuracy).toBe(88);
    expect(quality.notes).toBe("true");
  });
});
