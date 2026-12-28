import { describe, expect, it } from "vitest";
import { extractJsonObject } from "@/lib/llm/http";
import { completionText } from "@/lib/llm/providers";
import { encryptSecret, decryptSecret } from "@/lib/security/encryption";

describe("llm json extraction", () => {
  it("parses fenced or surrounded JSON", () => {
    expect(extractJsonObject('prefix {"passed":true} suffix')).toEqual({ passed: true });
  });
});

describe("completion text", () => {
  it("reads string and part-array message content", () => {
    expect(completionText("  {\"ok\":true}  ")).toBe("{\"ok\":true}");
    expect(completionText([{ type: "text", text: "{\"ok\":" }, { type: "text", text: "true}" }])).toBe("{\"ok\":true}");
    expect(completionText(null)).toBe("");
  });
});

describe("secret encryption", () => {
  it("round-trips encrypted values", () => {
    const encrypted = encryptSecret("super-secret");
    expect(decryptSecret(encrypted)).toBe("super-secret");
  });
});
