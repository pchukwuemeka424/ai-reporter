import { describe, expect, it } from "vitest";
import { uniqueCalendarEvents } from "@/lib/topics/calendar";

describe("unique calendar events", () => {
  it("keeps one copy of a repeated title and prefers the scheduled item", () => {
    const unique = uniqueCalendarEvents([
      {
        id: "planned",
        title: "Why questions to ask before you pay for an AI-built website is now a board-level question",
        date: "2026-12-27",
        status: "planned",
        publications: [],
      },
      {
        id: "scheduled",
        title: "Why questions to ask before you pay for an AI-built website is now a board-level question",
        date: "2026-12-27",
        status: "scheduled",
        publications: [{ platform: "linkedin" }],
      },
      {
        id: "other",
        title: "Should You Audit AI-Built Websites Differently Than Human-Coded Ones?",
        date: "2026-12-27",
        status: "planned",
        publications: [],
      },
    ]);

    expect(unique.map((event) => event.id)).toEqual(["other", "scheduled"]);
  });

  it("keeps the earlier date when the same title appears twice with the same status", () => {
    const unique = uniqueCalendarEvents([
      {
        id: "later",
        title: "Should You Audit AI-Built Websites Differently Than Human-Coded Ones?",
        date: "2027-01-01",
        status: "planned",
      },
      {
        id: "earlier",
        title: "Should You Audit AI-Built Websites Differently Than Human-Coded Ones?",
        date: "2026-12-27",
        status: "planned",
      },
    ]);

    expect(unique).toHaveLength(1);
    expect(unique[0]?.id).toBe("earlier");
  });
});
