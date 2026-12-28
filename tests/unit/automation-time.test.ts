import { describe, expect, it } from "vitest";
import { cronPattern } from "@/lib/automation/config";
import { isDue, latestOccurrence, nextOccurrence } from "@/lib/automation/time";
import { cheapNewsletterModels } from "@/lib/automation/newsletter-models";

describe("automation schedule", () => {
  it("schedules delivery at 8 AM in the configured timezone across daylight saving", () => {
    expect(nextOccurrence("sendPosts", "08:00", "Europe/London", new Date("2026-12-28T07:00:00Z"))?.toISOString())
      .toBe("2026-12-28T08:00:00.000Z");
    expect(nextOccurrence("sendPosts", "08:00", "Europe/London", new Date("2026-07-01T06:00:00Z"))?.toISOString())
      .toBe("2026-07-01T07:00:00.000Z");
    expect(nextOccurrence("sendPosts", "08:00", "Asia/Tokyo", new Date("2026-12-28T00:00:00Z"))?.toISOString())
      .toBe("2026-12-28T23:00:00.000Z");
  });

  it("only catches up on occurrences after activation and within the current day", () => {
    const before = latestOccurrence("sendPosts", "08:00", "Europe/London", new Date("2026-12-28T07:59:00Z"));
    expect(before).toBeNull();
    const due = latestOccurrence("sendPosts", "08:00", "Europe/London", new Date("2026-12-28T09:00:00Z"));
    expect(isDue(due, "2026-12-28T07:00:00Z")).toBe(true);
    expect(isDue(due, "2026-12-28T08:30:00Z")).toBe(false);
    expect(isDue(due, undefined)).toBe(false);
  });

  it("builds daily and four-hour cron expressions", () => {
    expect(cronPattern("sendPosts", "08:00")).toBe("0 8 * * *");
    expect(cronPattern("research", "01:15")).toBe("15 1,5,9,13,17,21 * * *");
  });

  it("excludes expensive models from newsletter choices", () => {
    const models = cheapNewsletterModels("openrouter", [
      { id: "expensive", name: "Expensive", inputPerMillion: 5, outputPerMillion: 20 },
      { id: "cheap", name: "Cheap", inputPerMillion: 0.1, outputPerMillion: 0.4 },
      { id: "text-embedding-mini", name: "Embedding", inputPerMillion: 0.01, outputPerMillion: 0 },
    ]);
    expect(models.map((model) => model.id)).toEqual(["cheap"]);
  });
});
