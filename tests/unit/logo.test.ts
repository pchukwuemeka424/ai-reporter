import { describe, expect, it } from "vitest";
import { assertSafeLogo, detectLogoMime } from "@/lib/branding/logo";

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WEBP")]);
const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>");

describe("logo upload checks", () => {
  it("accepts png, jpeg, and webp magic bytes", () => {
    expect(detectLogoMime(png)).toBe("image/png");
    expect(detectLogoMime(jpeg)).toBe("image/jpeg");
    expect(detectLogoMime(webp)).toBe("image/webp");
    expect(assertSafeLogo("logo.png", "image/png", png)).toBe("image/png");
  });

  it("rejects svg and unknown files", () => {
    expect(() => assertSafeLogo("logo.svg", "image/svg+xml", svg)).toThrow(/SVG/);
    expect(() => assertSafeLogo("logo.bin", "application/octet-stream", Buffer.from("nope"))).toThrow(/PNG, JPEG, or WebP/);
  });
});
