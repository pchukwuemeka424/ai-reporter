import { UserError } from "@/lib/errors";

export const MAX_LOGO_BYTES = 1024 * 1024;

const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);

function startsWith(buffer: Buffer, bytes: number[]): boolean {
  return bytes.every((value, index) => buffer[index] === value);
}

export function detectLogoMime(buffer: Buffer): "image/png" | "image/jpeg" | "image/webp" | null {
  if (buffer.length >= 8 && startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png";
  }
  if (buffer.length >= 3 && startsWith(buffer, [0xff, 0xd8, 0xff])) {
    return "image/jpeg";
  }
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export function assertSafeLogo(filename: string, declaredType: string, buffer: Buffer): "image/png" | "image/jpeg" | "image/webp" {
  if (buffer.byteLength === 0) throw new UserError("Choose a logo image.");
  if (buffer.byteLength > MAX_LOGO_BYTES) throw new UserError("Logo images must be 1 MB or smaller.");
  const lower = filename.toLowerCase();
  if (lower.endsWith(".svg") || declaredType === "image/svg+xml") {
    throw new UserError("SVG logos are not supported. Upload a PNG, JPEG, or WebP image.");
  }
  const mimeType = detectLogoMime(buffer);
  if (!mimeType) throw new UserError("Upload a PNG, JPEG, or WebP logo.");
  if (declaredType && !ALLOWED_MIME.has(declaredType) && declaredType !== "application/octet-stream") {
    throw new UserError("Upload a PNG, JPEG, or WebP logo.");
  }
  return mimeType;
}
