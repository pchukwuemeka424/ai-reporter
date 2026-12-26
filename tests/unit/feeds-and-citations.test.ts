import { describe, expect, it } from "vitest";
import { parseFeedDate } from "@/lib/research/fetch";
import { buildNvdUrl, parseKev } from "@/lib/research/sources";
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
  it("sends NVD both ends of the date range", () => {
    const url = new URL(buildNvdUrl(new Date("2026-12-26T00:00:00Z")));
    expect(url.searchParams.get("pubStartDate")).toBe("2026-12-23T00:00:00.000Z");
    expect(url.searchParams.get("pubEndDate")).toBe("2026-12-26T00:00:00.000Z");
  });

  it("takes the newest CISA entries whatever order they arrive in", () => {
    const items = parseKev(
      {
        vulnerabilities: [
          { cveID: "CVE-2026-0001", dateAdded: "2026-12-01" },
          { cveID: "CVE-2021-0001", dateAdded: "2021-11-03" },
          { cveID: "CVE-2026-0002", dateAdded: "2026-12-20" },
        ],
      },
      2,
    );
    expect(items.map((item) => item.cveIds[0])).toEqual(["CVE-2026-0002", "CVE-2026-0001"]);
    expect(new Set(items.map((item) => item.url)).size).toBe(2);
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
