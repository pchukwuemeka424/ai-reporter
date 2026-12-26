import { describe, expect, it } from "vitest";
import { schedulePattern } from "@/lib/queue/schedules";
import { clientInputSchema } from "@/services/clients/client.service";

describe("client schedules", () => {
  it("builds a cron pattern from the client's generation time", () => {
    expect(schedulePattern(6, 0)).toBe("0 6 * * *");
    expect(schedulePattern(14, 30)).toBe("30 14 * * *");
  });

  it("accepts a complete client profile", () => {
    expect(
      clientInputSchema.safeParse({
        name: "Northwind",
        timezone: "Europe/London",
        platforms: ["linkedin"],
        postingSlots: [{ weekday: 2, time: "09:30", platform: "linkedin" }],
        approvers: ["12345"],
      }).success,
    ).toBe(true);
  });
});
