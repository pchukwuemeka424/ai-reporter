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
    const issues = validatePublicationStructure("Too short");
    expect(issues.length).toBeGreaterThan(0);
  });

  it("does not require hashtags or a closing question", () => {
    const text = `${"A cloned voice is now a business risk for finance teams. ".repeat(8)}Verify through a second channel.`;
    expect(validatePublicationStructure(text)).toEqual([]);
  });

  it("flags dashes, long openings, stock phrases and engagement bait", () => {
    const body = "Check who can open your customer records before you launch. ".repeat(8);
    const issuesFor = (text: string) => validatePublicationStructure(text).join("; ");
    const question = "What do you check first?";
    expect(issuesFor(`The site works. ${body}${question}`)).toBe("");
    expect(issuesFor(`The site works \u2014 for now. ${body}${question}`)).toContain("Dashes");
    expect(issuesFor(`${"word ".repeat(45)}ends here. ${body}${question}`)).toContain("Opening sentence");
    expect(issuesFor(`The site works. It\u2019s not just fast, it\u2019s fragile. ${body}${question}`)).toContain("AI phrasing");
    expect(issuesFor(`A game changer arrived. ${body}${question}`)).toContain("AI phrasing");
    expect(issuesFor(`The site works. Comment YES for the list. ${body}${question}`)).toContain("bait");
    expect(issuesFor(`A UK shop launched. ${body}${question}`)).toContain("country-specific");
    expect(issuesFor(`The NCSC published guidance. ${body}${question}`)).toContain("country-specific");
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

  it("accepts CVE identifiers and statistics only when the evidence contains them", () => {
    const body = "Check who can open your customer records before you launch. ".repeat(8);
    const text = `OWASP and Microsoft both discuss CVE-2026-12345, which affects 40% of servers. ${body}`;
    expect(validatePublicationStructure(text, [], { evidence: "CVE-2026-12345 affects 40 percent of servers" })).toEqual([]);
    expect(validatePublicationStructure(text, [], { evidence: "Nothing relevant" }).join()).toContain("CVE-2026-12345, 40%");
  });

  it("rejects emojis, headings, long lists, placeholders and cut-off text", () => {
    const body = "Check who can open your customer records before you launch. ".repeat(8);
    const issuesFor = (text: string) => validatePublicationStructure(text).join("; ");
    expect(issuesFor(`${body}Launch safely 🚀.`)).toContain("emojis");
    expect(issuesFor(`## Security\n${body}`)).toContain("headings");
    expect(issuesFor(`${body}\n${"- Check access.\n".repeat(7)}`)).toContain("bullet");
    expect(issuesFor(`${body}Contact [insert name].`)).toContain("placeholder");
    expect(issuesFor(`${body}And then the`)).toContain("incomplete");
    expect(issuesFor(body.repeat(10))).toContain("too long");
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
