import { describe, expect, it } from "vitest";
import {
  isCveHeadline,
  isDeskEvidence,
  isDuplicateTopic,
  scoreFreshness,
  scoreIdea,
  scoreTopicCandidate,
  topicMatchScore,
} from "@/lib/topics/scoring";
import type { IntelligenceItem } from "@/lib/research/sources";

const item: IntelligenceItem = {
  title: "Staff are pasting confidential files into AI tools",
  url: "https://example.org/shadow-ai",
  publisher: "NCSC",
  summary: "Businesses face shadow AI risk when staff upload confidential documents to generative tools.",
  publishedAt: new Date(),
  reliability: "official",
  sourceKey: "ncsc-rss",
  cveIds: [],
  retrieved: true,
};

describe("topic scoring", () => {
  it("scores fresh official AI-risk evidence highly", () => {
    const scores = scoreTopicCandidate(item, []);
    expect(scores.freshness).toBeGreaterThan(80);
    expect(scores.significance).toBeGreaterThan(70);
    expect(scores.total).toBeGreaterThan(60);
  });

  it("keeps AI-risk items as desk evidence and drops ordinary breach news", () => {
    expect(isDeskEvidence("Orlando Health confirms disruption caused by AI-powered ARTEX cyberattack")).toBe(true);
    expect(isDeskEvidence("Uncensored models are writing convincing phishing for finance teams")).toBe(true);
    expect(isDeskEvidence("Game marketplace itch.io discloses data breach affecting early users")).toBe(false);
    expect(isDeskEvidence("CVE-2026-1234 actively exploited in the wild", "Patch immediately.")).toBe(false);
  });

  it("does not treat CVE bulletins as desk stories", () => {
    expect(isCveHeadline("CVE-2026-1234 actively exploited in the wild")).toBe(true);
    expect(
      scoreTopicCandidate(
        { ...item, title: "CVE-2026-1234 actively exploited in the wild", summary: "Patch immediately.", sourceKey: "nvd-cve", cveIds: ["CVE-2026-1234"] },
        [],
      ).significance,
    ).toBeLessThan(20);
  });

  it("keeps vibe coding stories, including ones that cite a CVE in the body", () => {
    expect(isDeskEvidence("Vibe coded apps are leaking customer records")).toBe(true);
    expect(isDeskEvidence("Lovable projects exposed API keys, researchers say")).toBe(true);
    expect(isDeskEvidence("Vibe coding platform flaw exposed user data", "Tracked as CVE-2026-1234.")).toBe(true);
    expect(isDeskEvidence("CVE-2026-1234 in a vibe coding platform")).toBe(false);
    expect(isDeskEvidence("Lovable launches a new pricing page")).toBe(false);
  });

  it("totals idea scores in code and caps originality for repeated titles", () => {
    const flat = { title: "Who owns the leak", hookStrength: 80, discussionPotential: 80, audienceRelevance: 80, leadPotential: 80, originality: 80 };
    expect(scoreIdea(flat, []).total).toBe(80);
    expect(scoreIdea({ ...flat, hookStrength: 400 }, []).hookStrength).toBe(100);
    expect(scoreIdea(flat, ["Who owns the leak"]).originality).toBe(0);
  });

  it("matches stored stories on meaning-bearing words only", () => {
    const query = "Security risks of vibe coded websites";
    expect(topicMatchScore(query, "Vibe coded websites expose databases", "")).toBeGreaterThan(0);
    expect(topicMatchScore(query, "Security risk of the week", "What you should know about cyber security.")).toBe(0);
  });

  it("reduces freshness for old items", () => {
    expect(scoreFreshness(new Date(Date.now() - 40 * 24 * 60 * 60 * 1000))).toBeLessThan(50);
  });

  it("detects duplicate topics", () => {
    expect(isDuplicateTopic("Shadow AI data leaks in finance", ["Shadow AI data leaks in finance teams"])).toBe(true);
  });
});
