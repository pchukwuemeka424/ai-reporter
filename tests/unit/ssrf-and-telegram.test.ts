import { describe, expect, it } from "vitest";
import { isPrivateAddress } from "@/lib/security/ssrf";
import { createCallbackData, parseCallbackData } from "@/lib/telegram/client";
import { chunkText, cosineSimilarity } from "@/lib/rag/chunk";

describe("ssrf protection", () => {
  it("blocks private addresses", () => {
    expect(isPrivateAddress("127.0.0.1")).toBe(true);
    expect(isPrivateAddress("10.0.0.8")).toBe(true);
    expect(isPrivateAddress("8.8.8.8")).toBe(false);
  });
});

describe("telegram callbacks", () => {
  it("signs and rejects tampered callbacks", () => {
    const data = createCallbackData("approve", "abc123", "nonce1");
    expect(parseCallbackData(data)?.action).toBe("approve");
    expect(parseCallbackData(data.replace("approve", "reject"))).toBeNull();
  });
});

describe("rag helpers", () => {
  it("chunks text with overlap", () => {
    const chunks = chunkText("Sentence one. ".repeat(80), 80, 10);
    expect(chunks.length).toBeGreaterThan(1);
  });

  it("computes cosine similarity", () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1);
  });
});
