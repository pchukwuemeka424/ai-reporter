import { describe, expect, it } from "vitest";
import { hasDashPunctuation, humanise } from "@/lib/content/humanise";

describe("humanise", () => {
  it.each([
    ["The tool \u2014 built in a day \u2014 leaked.", "The tool, built in a day, leaked."],
    ["The app worked \u2014 it leaked every order.", "The app worked. It leaked every order."],
    ["Naming an owner is only the start \u2014 audits and human review are essential.", "Naming an owner is only the start. Audits and human review are essential."],
    ["The law holds you accountable\u2014not the AI.", "The law holds you accountable, not the AI."],
    ["They skipped the one check \u2014 the one that is boring.", "They skipped the one check, the one that is boring."],
    ["It worked\u2014until Monday.", "It worked, until Monday."],
    ["One check - the boring one - saved them.", "One check, the boring one, saved them."],
    ["Nobody looked -- not once.", "Nobody looked, not once."],
    ["Is it safe? \u2014 Ask first.", "Is it safe? Ask first."],
    ["AI\u2013generated code", "AI-generated code"],
    ["- Check the keys\n\u2014 Check the logins", "• Check the keys\n• Check the logins"],
    ["NCSC guidance \u2014 https://example.org/a-b--c", "NCSC guidance: https://example.org/a-b--c"],
    ["Wait \u2014", "Wait"],
  ])("rewrites %j", (input, expected) => {
    expect(humanise(input)).toBe(expected);
    expect(hasDashPunctuation(humanise(input))).toBe(false);
  });

  it.each([
    "Turn on two-factor login for part-time staff.",
    "Allow 10\u201320 minutes, or 5 - 10 if you are quick.",
    "Budget \u00a310\u2013\u00a320 a month.",
    "Read https://example.org/vibe-coding\u2014guide first.",
    "First line.\n\nSecond line.",
  ])("leaves %j alone", (text) => {
    expect(humanise(text)).toBe(text);
    expect(hasDashPunctuation(text)).toBe(false);
  });
});
