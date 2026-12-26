import { describe, expect, it } from "vitest";
import { isDuplicateTopic } from "@/lib/topics/scoring";
import { classifyReliability, verificationPassed } from "@/lib/verification/sources";

describe("duplicate detection and source verification", () => {
  it("flags near-duplicate archive titles", () => {
    expect(
      isDuplicateTopic("CISA adds exploited VPN vulnerability", [
        "CISA adds exploited VPN vulnerability to KEV",
      ]),
    ).toBe(true);
  });

  it("classifies official publishers", () => {
    expect(classifyReliability("CISA", "https://www.cisa.gov/news")).toBe("official");
  });

  it("requires retrieved evidence text", () => {
    expect(
      verificationPassed([
        {
          ref: "S1",
          sourceUrl: "https://www.cisa.gov",
          sourceTitle: "Advisory",
          publisher: "CISA",
          retrievalDate: new Date().toISOString(),
          extractedText: "short",
          reliability: "official",
          claimsSupported: [],
        },
      ]),
    ).toBe(false);
  });
});
