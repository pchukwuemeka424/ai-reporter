import { describe, expect, it } from "vitest";
import { composePostText, hashPostText } from "@/lib/content/post-text";
import { toLinkedInCommentary } from "@/lib/publishing/linkedin-text";
import { nextPostingSlot } from "@/lib/publishing/slots";
import { fromZonedTime } from "date-fns-tz";

describe("post text", () => {
  it("hashes the exact approved text", () => {
    const text = composePostText({ fullContent: "Approved post\n\n" });
    expect(text).toBe("Approved post");
    expect(hashPostText(text)).toBe(hashPostText("Approved post"));
    expect(hashPostText(text)).not.toBe(hashPostText("Approved post."));
  });

  it("escapes LinkedIn reserved characters and keeps hashtags", () => {
    expect(toLinkedInCommentary("See (this) #CyberSecurity and a_b")).toBe(
      "See \\(this\\) #CyberSecurity and a\\_b",
    );
  });
});

describe("posting slots", () => {
  it("picks the next free slot in the client timezone", () => {
    const now = fromZonedTime("2026-12-22T08:00:00", "Europe/London"); // Tuesday
    const slot = nextPostingSlot(
      [
        { weekday: 2, time: "09:30", platform: "linkedin" },
        { weekday: 2, time: "09:30", platform: "facebook" },
      ],
      "linkedin",
      "Europe/London",
      [],
      now,
    );
    expect(slot?.toISOString()).toBe(fromZonedTime("2026-12-22T09:30:00", "Europe/London").toISOString());
  });

  it("skips a slot that is already taken", () => {
    const now = fromZonedTime("2026-12-22T08:00:00", "Europe/London");
    const taken = fromZonedTime("2026-12-22T09:30:00", "Europe/London");
    const slot = nextPostingSlot(
      [
        { weekday: 2, time: "09:30" },
        { weekday: 3, time: "10:00" },
      ],
      "linkedin",
      "Europe/London",
      [taken],
      now,
    );
    expect(slot?.toISOString()).toBe(fromZonedTime("2026-12-23T10:00:00", "Europe/London").toISOString());
  });
});
