import { describe, expect, it } from "vitest";
import { extractJsonObject } from "@/lib/llm/http";
import { encryptSecret, decryptSecret } from "@/lib/security/encryption";
import { hashPassword, verifyPassword } from "@/lib/auth/password";

describe("llm json extraction", () => {
  it("parses fenced or surrounded JSON", () => {
    expect(extractJsonObject('prefix {"passed":true} suffix')).toEqual({ passed: true });
  });
});

describe("secret encryption", () => {
  it("round-trips encrypted values", () => {
    const encrypted = encryptSecret("super-secret");
    expect(decryptSecret(encrypted)).toBe("super-secret");
  });
});

describe("password hashing", () => {
  it("verifies bcrypt hashes", async () => {
    const hash = await hashPassword("ChangeMeNow!234");
    expect(await verifyPassword("ChangeMeNow!234", hash)).toBe(true);
    expect(await verifyPassword("wrong", hash)).toBe(false);
  });
});
