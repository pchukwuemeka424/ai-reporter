import { describe, expect, it } from "vitest";
import { parseFeedDate } from "@/lib/research/fetch";
import { CONTENT_PILLARS, PILLAR_REFERENCES, POST_ONLY_SOURCE_KEYS, RESEARCH_SOURCES, RETIRED_SOURCE_KEYS } from "@/config/defaults";
import { findUnknownLinks } from "@/lib/content/quality";
import { linkFactsToSources } from "@/services/topics/evidence.service";
import { canApplyDecision } from "@/lib/approvals/validation";
import type { EvidenceRecord } from "@/types";

const evidence = (ref: string): EvidenceRecord => ({
  ref,
  sourceUrl: `https://example.org/${ref}`,
  sourceTitle: ref,
  publisher: "Example",
  retrievalDate: "2026-01-01",
  extractedText: "text",
  reliability: "official",
  claimsSupported: [],
});

describe("feeds", () => {
  it("restores vulnerability feeds for posts and replaces the broken ICO feed", () => {
    const keys: string[] = RESEARCH_SOURCES.map((source) => source.key);
    expect(keys).toEqual(expect.arrayContaining(["cisa-kev", "enisa-rss", "privacy-international"]));
    expect(RETIRED_SOURCE_KEYS).toEqual(expect.arrayContaining(["nvd-cve", "ico-news"]));
    expect(keys.filter((key) => RETIRED_SOURCE_KEYS.includes(key))).toEqual([]);
    expect(POST_ONLY_SOURCE_KEYS).toContain("cisa-kev");
  });

  it("gives every category standing reference sources", () => {
    expect(CONTENT_PILLARS.filter((pillar) => !PILLAR_REFERENCES[pillar.key]?.length).map((pillar) => pillar.key)).toEqual([]);
  });

  it("reads dates with European zone names", () => {
    expect(parseFeedDate("Mon, 21 Dec 2026 16:48:57 CET")?.toISOString()).toBe("2026-12-21T15:48:57.000Z");
    expect(parseFeedDate("nonsense")).toBeUndefined();
  });
});

describe("citations", () => {
  it("drops facts without a real source and sources without a fact", () => {
    const { facts, cited } = linkFactsToSources(
      [
        { fact: "Supported", sources: ["S1"] },
        { fact: "Invented source", sources: ["S9"] },
        { fact: "No source", sources: [] },
      ],
      [evidence("S1"), evidence("S2")],
    );
    expect(facts).toEqual(["Supported"]);
    expect(cited.map((item) => item.ref)).toEqual(["S1"]);
  });

  it("spots links that are not verified sources", () => {
    const text = "Read https://example.org/a/. Also (https://evil.example/b).";
    expect(findUnknownLinks(text, ["https://example.org/a"])).toEqual(["https://evil.example/b"]);
  });
});

describe("failed drafts", () => {
  it("can be reworked but not approved", () => {
    expect(canApplyDecision("fact_check_failed", "edit")).toBe(true);
    expect(canApplyDecision("quality_failed", "regenerate")).toBe(true);
    expect(canApplyDecision("safety_failed", "approve")).toBe(false);
  });
});
