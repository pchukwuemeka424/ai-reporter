import { withAuth } from "@/lib/api/guarded";
import { jsonError, jsonOk } from "@/lib/api/http";
import { connectDatabase } from "@/lib/database/connection";
import { KnowledgeDocument } from "@/models/KnowledgeDocument";
import { retrieveRelevantChunks } from "@/lib/rag/retrieve";
import { ingestKnowledgeDocument } from "@/services/rag/ingest.service";
import { assertSafeUpload, extractTextFromUpload } from "@/lib/rag/extract";
import { getEnv } from "@/config/env";

export async function GET(request: Request) {
  return withAuth(request, async () => {
    await connectDatabase();
    const url = new URL(request.url);
    const query = url.searchParams.get("q");
    const documents = await KnowledgeDocument.find().sort({ createdAt: -1 }).limit(100).lean();
    const results = query ? await retrieveRelevantChunks(query) : [];
    return jsonOk({ documents, results });
  });
}

export async function POST(request: Request) {
  return withAuth(
    request,
    async () => {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        return jsonError("File is required", 400);
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      assertSafeUpload(file.name, file.type, buffer.byteLength, getEnv().MAX_UPLOAD_BYTES);
      const extracted = await extractTextFromUpload(file.name, buffer);
      const ingested = await ingestKnowledgeDocument({
        title: String(form.get("title") || file.name),
        text: extracted.text,
        documentType: extracted.documentType,
        publisher: String(form.get("publisher") || "Upload"),
        category: String(form.get("category") || "reference"),
        originalFilename: file.name,
        mimeType: file.type,
        byteSize: buffer.byteLength,
      });
      return jsonOk(ingested);
    },
    { mutate: true, limit: 20 },
  );
}
