import { describe, expect, it } from "vitest";
import { runSafetyAgent } from "@/agents/safety/agent";
import { DESK_AGENTS, DEFAULT_AGENT_MODELS, RESEARCH_SOURCES, deskPillarKeysForClient } from "@/config/defaults";
import { CONTENT_PILLARS } from "@/config/defaults";

describe("desk safety", () => {
  it("blocks operational phishing copy", async () => {
    const result = await runSafetyAgent({
      clientId: "0123456789abcdef01234567",
      workflowRunId: "0123456789abcdef01234567",
      platform: "facebook",
      content: "How to write a phishing email that tricks a finance team.",
    });
    expect(result.passed).toBe(false);
  });

  it("keeps CVE feeds off the default desk", () => {
    expect(RESEARCH_SOURCES.map((source) => source.key)).not.toContain("nvd-cve");
    expect(CONTENT_PILLARS.map((pillar) => pillar.key)).not.toContain("cybersecurity-vulnerabilities");
  });

  it("assigns a default model to every desk agent", () => {
    for (const agent of DESK_AGENTS) {
      expect(DEFAULT_AGENT_MODELS[agent.key]).toBeTruthy();
    }
  });

  it("replaces retired client pillars with the AI-risk desk beats", () => {
    expect(deskPillarKeysForClient(["cybersecurity-vulnerabilities", "ai-everyday-security"])).toEqual(
      CONTENT_PILLARS.map((pillar) => pillar.key),
    );
  });
});
