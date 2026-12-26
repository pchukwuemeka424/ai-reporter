import { createHash } from "node:crypto";
import { PDFParse } from "pdf-parse";
import mammoth from "mammoth";
import { cleanText } from "@/lib/rag/chunk";

const ALLOWED_MIME = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "text/markdown",
  "text/x-markdown",
]);

const ALLOWED_EXT = new Set([".pdf", ".docx", ".txt", ".md", ".markdown"]);

export function hashContent(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

export function assertSafeUpload(filename: string, mimeType: string, size: number, maxBytes: number): void {
  const lower = filename.toLowerCase();
  const extension = lower.slice(lower.lastIndexOf("."));
  if (!ALLOWED_EXT.has(extension)) {
    throw new Error("Unsupported file extension");
  }
  if (mimeType && !ALLOWED_MIME.has(mimeType) && mimeType !== "application/octet-stream") {
    throw new Error("Unsupported MIME type");
  }
  if (size <= 0 || size > maxBytes) {
    throw new Error("File exceeds the allowed size");
  }
}

export async function extractTextFromUpload(
  filename: string,
  buffer: Buffer,
): Promise<{ text: string; documentType: "pdf" | "docx" | "txt" | "markdown" }> {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf")) {
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      return { text: cleanText(result.text ?? ""), documentType: "pdf" };
    } finally {
      await parser.destroy();
    }
  }
  if (lower.endsWith(".docx")) {
    const result = await mammoth.extractRawText({ buffer });
    return { text: cleanText(result.value ?? ""), documentType: "docx" };
  }
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
    return { text: cleanText(buffer.toString("utf8")), documentType: "markdown" };
  }
  return { text: cleanText(buffer.toString("utf8")), documentType: "txt" };
}
