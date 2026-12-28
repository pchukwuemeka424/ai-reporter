import { describe, expect, it } from "vitest";
import {
  factCheckOutputSchema,
  qualityOutputSchema,
  strategyOutputSchema,
  verificationOutputSchema,
} from "@/agents/schemas";

describe("agent output schemas", () => {
  it("accepts boolean suitability notes from the strategy model", () => {
    const parsed = strategyOutputSchema.parse({
      audience: "School leaders",
      angle: "Ask who is accountable",
      timeliness: true,
      engagementOpportunity: ["Ask a question", "Invite a reply"],
      originality: "Desk-originated",
      facebookSuitability: true,
      linkedinSuitability: false,
      discussionQuestion: "Who signs off on classroom AI tools?",
    });

    expect(parsed.hook).toBe("");
    expect(parsed.exampleScenario).toBe("");
    expect(parsed.facebookSuitability).toBe("true");
    expect(parsed.linkedinSuitability).toBe("false");
    expect(parsed.timeliness).toBe("true");
    expect(parsed.engagementOpportunity).toContain("Ask a question");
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
