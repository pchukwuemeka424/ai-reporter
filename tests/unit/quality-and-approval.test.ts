import { describe, expect, it } from "vitest";
import { canSubmitForApproval, computeQualityTotal, reviewNotes, validatePublicationStructure } from "@/lib/content/quality";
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

  it("does not require hashtags on a reporter package", () => {
    const text = `${"A cloned voice is now a business risk for finance teams. ".repeat(8)}Who is allowed to trust a phone call?`;
    expect(validatePublicationStructure("linkedin", text)).toEqual([]);
  });

  it("flags dashes, long openings, stock phrases and engagement bait", () => {
    const body = "Check who can open your customer records before you launch. ".repeat(8);
    const issuesFor = (text: string) => validatePublicationStructure("linkedin", text).join("; ");
    const question = "What do you check first?";
    expect(issuesFor(`The site works. ${body}${question}`)).toBe("");
    expect(issuesFor(`The site works \u2014 for now. ${body}${question}`)).toContain("Dashes");
    expect(issuesFor(`${"word ".repeat(30)}ends here. ${body}${question}`)).toContain("Opening sentence");
    expect(issuesFor(`The site works. It\u2019s not just fast, it\u2019s fragile. ${body}${question}`)).toContain("AI phrasing");
    expect(issuesFor(`A game changer arrived. ${body}${question}`)).toContain("AI phrasing");
    expect(issuesFor(`The site works. Comment YES for the list. ${body}${question}`)).toContain("bait");
    expect(issuesFor(`A UK shop launched. ${body}${question}`)).toContain("Country names");
    expect(issuesFor(`The NCSC published guidance. ${body}${question}`)).toContain("Named organisations");
  });

  it("passes every fact-check and safety reason on to the next attempt, once each", () => {
    const notes = reviewNotes({
      fact: { issues: ["Claim A has no source"], unsupportedClaims: ["Claim A has no source"], correctedNotes: "" },
      safety: { issues: [], requiredEdits: ["Remove the name"] },
      quality: "Shorten the opening",
      structure: ["Post is too long"],
    });
    expect(notes).toBe("Claim A has no source | Remove the name | Post is too long | Shorten the opening");
  });

  it("rejects CVE recap copy", () => {
    const text = `${"CISA adds a flaw. ".repeat(20)}What will you patch first?`;
    expect(validatePublicationStructure("facebook", text).some((issue) => issue.includes("CVE"))).toBe(true);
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
