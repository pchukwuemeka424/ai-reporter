import { describe, expect, it } from "vitest";
import {
  isDuplicateTopic,
  scoreFreshness,
  scoreTopicCandidate,
} from "@/lib/topics/scoring";
import type { IntelligenceItem } from "@/lib/research/sources";

const item: IntelligenceItem = {
  title: "CVE-2026-1234 actively exploited in the wild",
  url: "https://nvd.nist.gov/vuln/detail/CVE-2026-1234",
  publisher: "NIST NVD",
  summary: "A critical vulnerability is being exploited. Organisations should patch immediately.",
  publishedAt: new Date(),
  reliability: "official",
  sourceKey: "nvd-cve",
  cveIds: ["CVE-2026-1234"],
  retrieved: true,
};

describe("topic scoring", () => {
  it("scores fresh official CVE items highly", () => {
    const scores = scoreTopicCandidate(item, []);
    expect(scores.freshness).toBeGreaterThan(80);
    expect(scores.significance).toBeGreaterThan(80);
    expect(scores.total).toBeGreaterThan(70);
  });

  it("reduces freshness for old items", () => {
    expect(scoreFreshness(new Date(Date.now() - 40 * 24 * 60 * 60 * 1000))).toBeLessThan(50);
  });

  it("detects duplicate topics", () => {
    expect(isDuplicateTopic("Shadow AI data leaks in finance", ["Shadow AI data leaks in finance teams"])).toBe(true);
  });
});
