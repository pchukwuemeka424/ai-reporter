import { getEnv } from "@/config/env";
import { connectDatabase } from "@/lib/database/connection";
import { embedTexts } from "@/lib/llm/client";
import { cosineSimilarity } from "@/lib/rag/chunk";
import { ResearchDocument } from "@/models/ResearchDocument";
import { writeAuditLog } from "@/services/audit/audit.service";
import { getSettings } from "@/services/settings/settings.service";
import type { RetrievedChunk } from "@/types";

export async function retrieveRelevantChunks(
  query: string,
  filters: { clientId: string; category?: string; documentType?: string },
): Promise<RetrievedChunk[]> {
  await connectDatabase();
  const env = getEnv();
  const settings = await getSettings();
  const topK = settings.rag?.topK ?? 6;
  void writeAuditLog({
    actorType: "system",
    action: "rag.query",
    resourceType: "knowledge",
    details: { query, clientId: filters.clientId },
  }).catch(() => undefined);
  const embedding = await embedTexts([query]);
  const queryVector = embedding.vectors[0];

  if (env.ATLAS_VECTOR_SEARCH_ENABLED) {
    const pipeline: Record<string, unknown>[] = [
      {
        $vectorSearch: {
          index: env.ATLAS_VECTOR_INDEX,
          path: "embedding",
          queryVector,
          numCandidates: Math.max(50, topK * 10),
          limit: topK,
          filter: {
            clientId: filters.clientId,
            ...(filters.category ? { category: filters.category } : {}),
            ...(filters.documentType ? { documentType: filters.documentType } : {}),
          },
        },
      },
      {
        $project: {
          text: 1,
          title: 1,
          sourceUrl: 1,
          publisher: 1,
          category: 1,
          knowledgeDocumentId: 1,
          score: { $meta: "vectorSearchScore" },
        },
      },
    ];
    const results = await ResearchDocument.aggregate(pipeline as never);
    return results.map((item) => ({
      documentId: String(item.knowledgeDocumentId),
      chunkId: String(item._id),
      title: item.title,
      text: item.text,
      score: item.score ?? 0,
      sourceUrl: item.sourceUrl ?? undefined,
      publisher: item.publisher ?? undefined,
      category: item.category ?? undefined,
    }));
  }

  const queryFilter: Record<string, unknown> = { clientId: filters.clientId };
  if (filters.category) queryFilter.category = filters.category;
  if (filters.documentType) queryFilter.documentType = filters.documentType;
  const candidates = await ResearchDocument.find(queryFilter).limit(500).lean();
  return candidates
    .map((item) => ({
      documentId: String(item.knowledgeDocumentId),
      chunkId: String(item._id),
      title: item.title,
      text: item.text,
      score: cosineSimilarity(queryVector, item.embedding ?? []),
      sourceUrl: item.sourceUrl ?? undefined,
      publisher: item.publisher ?? undefined,
      category: item.category ?? undefined,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}
