import { connectDatabase } from "@/lib/database/connection";
import { embedTexts } from "@/lib/llm/client";
import { chunkText, cleanText } from "@/lib/rag/chunk";
import { hashContent } from "@/lib/rag/extract";
import { KnowledgeDocument } from "@/models/KnowledgeDocument";
import { ResearchDocument } from "@/models/ResearchDocument";
import { getSettings } from "@/services/settings/settings.service";
import { getEnv } from "@/config/env";

export async function ingestKnowledgeDocument(input: {
  clientId: string;
  title: string;
  text: string;
  documentType: "pdf" | "docx" | "txt" | "markdown" | "web" | "advisory" | "guideline" | "publication";
  publisher?: string;
  sourceUrl?: string;
  category?: string;
  publishedAt?: Date;
  originalFilename?: string;
  mimeType?: string;
  byteSize?: number;
}) {
  await connectDatabase();
  const cleaned = cleanText(input.text);
  if (!cleaned) {
    throw new Error("Document contained no extractable text");
  }

  const contentHash = hashContent(cleaned);
  const existing = await KnowledgeDocument.findOne({ clientId: input.clientId, contentHash });
  if (existing) {
    return { duplicate: true, document: existing };
  }

  const settings = await getSettings();
  const document = await KnowledgeDocument.create({
    clientId: input.clientId,
    title: input.title,
    publisher: input.publisher ?? "Internal",
    sourceUrl: input.sourceUrl,
    documentType: input.documentType,
    publishedAt: input.publishedAt,
    retrievedAt: new Date(),
    category: input.category,
    contentHash,
    indexingStatus: "processing",
    originalFilename: input.originalFilename,
    mimeType: input.mimeType,
    byteSize: input.byteSize,
  });

  try {
    const chunks = chunkText(cleaned, settings.rag?.chunkSize ?? 900, settings.rag?.chunkOverlap ?? 150);
    const embeddings = await embedTexts(chunks);
    const env = getEnv();
    await ResearchDocument.insertMany(
      chunks.map((text, index) => ({
        clientId: input.clientId,
        knowledgeDocumentId: document._id,
        chunkIndex: index,
        text,
        embedding: embeddings.vectors[index],
        embeddingModel: embeddings.model || env.EMBEDDING_MODEL,
        title: input.title,
        publisher: input.publisher,
        sourceUrl: input.sourceUrl,
        documentType: input.documentType,
        category: input.category,
        publishedAt: input.publishedAt,
        retrievedAt: new Date(),
        contentHash: hashContent(`${contentHash}:${index}:${text}`),
      })),
    );
    document.indexingStatus = "indexed";
    document.chunkCount = chunks.length;
    document.embeddingModel = embeddings.model;
    await document.save();
    return { duplicate: false, document };
  } catch (error) {
    document.indexingStatus = "failed";
    document.indexingError = error instanceof Error ? error.message : "Indexing failed";
    await document.save();
    throw error;
  }
}
