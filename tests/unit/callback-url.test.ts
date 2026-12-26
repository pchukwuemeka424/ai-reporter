import { describe, expect, it } from "vitest";
import { safeCallbackUrl } from "@/lib/auth/callback-url";

describe("callback urls", () => {
  it("keeps internal paths and rejects outside redirects", () => {
    expect(safeCallbackUrl("/dashboard/studio")).toBe("/dashboard/studio");
    expect(safeCallbackUrl("https://evil.example")).toBe("/dashboard");
    expect(safeCallbackUrl("//evil.example")).toBe("/dashboard");
    expect(safeCallbackUrl("/\\evil.example")).toBe("/dashboard");
    expect(safeCallbackUrl(null)).toBe("/dashboard");
  });
});
