import { describe, expect, it } from "vitest";
import { canSubmitForApproval, computeQualityTotal, validatePublicationStructure } from "@/lib/content/quality";
import { canApplyDecision, nextStatusForDecision } from "@/lib/approvals/validation";
import { verificationPassed } from "@/lib/verification/sources";

describe("quality scoring", () => {
  it("applies editorial weights", () => {
    const total = computeQualityTotal({
      factualAccuracy: 100,
      timeliness: 100,
      engagement: 100,
      originality: 100,
      clarity: 100,
      sourceQuality: 100,
    });
    expect(total).toBe(100);
  });

  it("never lets quality override failed fact-check or safety", () => {
    expect(
      canSubmitForApproval({
        factCheckPassed: false,
        safetyPassed: true,
        qualityTotal: 99,
        minimumScore: 80,
      }),
    ).toBe(false);
  });

  it("validates publication structure", () => {
    const issues = validatePublicationStructure("facebook", "Too short");
    expect(issues.length).toBeGreaterThan(0);
  });
});

describe("approval validation", () => {
  it("allows independent pending decisions", () => {
    expect(canApplyDecision("pending_approval", "approve")).toBe(true);
    expect(nextStatusForDecision("approve")).toBe("approved");
    expect(canApplyDecision("approved", "reject")).toBe(false);
  });
});

describe("source verification", () => {
  it("fails when evidence is missing", () => {
    expect(verificationPassed([])).toBe(false);
  });
});
