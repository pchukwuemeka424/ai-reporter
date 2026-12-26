import { describe, expect, it } from "vitest";
import { canSubmitForApproval } from "@/lib/content/quality";

describe("agent state transitions", () => {
  it("requires verification gates before approval readiness", () => {
    const ready = canSubmitForApproval({
      factCheckPassed: true,
      safetyPassed: true,
      qualityTotal: 82,
      minimumScore: 80,
    });
    const blocked = canSubmitForApproval({
      factCheckPassed: true,
      safetyPassed: false,
      qualityTotal: 95,
      minimumScore: 80,
    });
    expect(ready).toBe(true);
    expect(blocked).toBe(false);
  });
});
