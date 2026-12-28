import { Types } from "mongoose";
import { z } from "zod";
import { withClient } from "@/lib/api/guarded";
import { jsonError, jsonOk } from "@/lib/api/http";
import { UserError } from "@/lib/errors";
import { getEnv } from "@/config/env";
import { retrieveRelevantChunks } from "@/lib/rag/retrieve";
import { assertSafeUpload, extractTextFromUpload } from "@/lib/rag/extract";
import { fetchReadableDocument } from "@/lib/research/fetch";
import { assertSafeUrl } from "@/lib/security/ssrf";
import { truncate } from "@/lib/utils";
import { AuditLog } from "@/models/AuditLog";
import { ContentPillar } from "@/models/ContentPillar";
import { KnowledgeDocument } from "@/models/KnowledgeDocument";
import { ResearchDocument } from "@/models/ResearchDocument";
import { ingestKnowledgeDocument } from "@/services/rag/ingest.service";
import { getSettings } from "@/services/settings/settings.service";
import { SystemSettings } from "@/models/SystemSettings";
import { writeAuditLog } from "@/services/audit/audit.service";

const POLICY_TYPES = new Set(["guideline", "advisory"]);
const POLICY_CATEGORIES = new Set(["policy", "policies", "guideline", "guide", "guides"]);

function weekAgo() {
  return new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
}

function originFor(doc: {
  originalFilename?: string;
  documentType: string;
  sourceUrl?: string;
  publisher?: string;
}) {
  if (doc.originalFilename || doc.publisher === "Upload") return "upload" as const;
  if (doc.documentType === "web" || Boolean(doc.sourceUrl)) return "web" as const;
  return "upload" as const;
}

function isPolicy(doc: { documentType: string; category?: string; title: string }) {
  return (
    POLICY_TYPES.has(doc.documentType) ||
    POLICY_CATEGORIES.has((doc.category ?? "").toLowerCase()) ||
    /\b(policy|policies|guideline|guide)\b/i.test(doc.title)
  );
}

function typeLabel(documentType: string) {
  if (documentType === "pdf") return "PDF";
  if (documentType === "docx") return "DOCX";
  if (documentType === "markdown") return "MD";
  if (documentType === "web") return "Web";
  if (documentType === "txt") return "Text";
  if (documentType === "guideline") return "Guide";
  if (documentType === "advisory") return "Advisory";
  return documentType.toUpperCase();
}

function asUserError(error: unknown, fallback: string) {
  if (error instanceof UserError) return error;
  return new UserError(error instanceof Error ? error.message : fallback);
}

export async function GET(request: Request) {
  return withClient(request, async (client) => {
    const clientId = String(client._id);
    const url = new URL(request.url);
    const query = url.searchParams.get("q")?.trim() ?? "";
    const documentId = url.searchParams.get("id");

    if (documentId) {
      if (!Types.ObjectId.isValid(documentId)) throw new UserError("Document not found.", 404);
      const document = await KnowledgeDocument.findOne({ _id: documentId, clientId }).lean();
      if (!document) throw new UserError("Document not found.", 404);
      const chunks = await ResearchDocument.find({ clientId, knowledgeDocumentId: document._id })
        .sort({ chunkIndex: 1 })
        .limit(8)
        .select("text chunkIndex")
        .lean();
      return jsonOk({
        document: {
          id: String(document._id),
          title: document.title,
          publisher: document.publisher,
          sourceUrl: document.sourceUrl,
          documentType: document.documentType,
          category: document.category,
          indexingStatus: document.indexingStatus,
          indexingError: document.indexingError,
          chunkCount: document.chunkCount,
          originalFilename: document.originalFilename,
          byteSize: document.byteSize,
          createdAt: document.createdAt,
        },
        chunks: chunks.map((chunk) => ({ index: chunk.chunkIndex, text: chunk.text })),
      });
    }

    const since = weekAgo();
    const [documents, pillars, excerpts, settings, ragQueries, ragQueriesThisWeek] = await Promise.all([
      KnowledgeDocument.find({ clientId }).sort({ createdAt: -1 }).lean(),
      ContentPillar.find().sort({ name: 1 }).lean(),
      ResearchDocument.find({ clientId, chunkIndex: 0 }).select("knowledgeDocumentId text").lean(),
      getSettings(),
      AuditLog.countDocuments({ resourceType: "knowledge", action: "rag.query" }),
      AuditLog.countDocuments({ resourceType: "knowledge", action: "rag.query", createdAt: { $gte: since } }),
    ]);

    const pillarByKey = new Map(pillars.map((pillar) => [pillar.key, pillar]));
    const excerptById = new Map(excerpts.map((chunk) => [String(chunk.knowledgeDocumentId), chunk.text]));
    const missingSizeIds = documents.filter((doc) => !doc.byteSize).map((doc) => doc._id);
    const chunkBytes = missingSizeIds.length
      ? await ResearchDocument.aggregate<{ _id: unknown; bytes: number }>([
          { $match: { clientId: client._id, knowledgeDocumentId: { $in: missingSizeIds } } },
          { $group: { _id: "$knowledgeDocumentId", bytes: { $sum: { $strLenBytes: "$text" } } } },
        ])
      : [];
    const bytesById = new Map(chunkBytes.map((row) => [String(row._id), row.bytes]));

    const items = documents.map((document) => {
      const pillar = document.category ? pillarByKey.get(document.category) : undefined;
      const excerpt = excerptById.get(String(document._id));
      const origin = originFor(document);
      return {
        id: String(document._id),
        title: document.title,
        publisher: document.publisher,
        sourceUrl: document.sourceUrl,
        description: truncate(excerpt || document.publisher || document.originalFilename || "Indexed knowledge document", 110),
        documentType: document.documentType,
        typeLabel: typeLabel(document.documentType),
        category: document.category ?? "",
        pillarKey: pillar?.key ?? "",
        pillarName: pillar?.name ?? (document.category || "Uncategorised"),
        indexingStatus: document.indexingStatus,
        indexingError: document.indexingError,
        chunkCount: document.chunkCount ?? 0,
        byteSize: document.byteSize ?? bytesById.get(String(document._id)) ?? 0,
        originalFilename: document.originalFilename,
        origin,
        policy: isPolicy(document),
        createdAt: document.createdAt,
        retrievedAt: document.retrievedAt,
      };
    });

    const indexed = items.filter((item) => item.indexingStatus === "indexed");
    const knowledgeSizeBytes = items.reduce((sum, item) => sum + item.byteSize, 0);
    const enabledPillars = pillars.filter((pillar) => pillar.enabled);
    const results = query ? await retrieveRelevantChunks(query, { clientId }) : [];

    return jsonOk({
      documents: items,
      results,
      pillars: enabledPillars.map((pillar) => ({
        key: pillar.key,
        name: pillar.name,
        count: items.filter((item) => item.pillarKey === pillar.key).length,
      })),
      types: [...new Set(items.map((item) => item.documentType))].map((type) => ({
        key: type,
        label: typeLabel(type),
        count: items.filter((item) => item.documentType === type).length,
      })),
      stats: {
        totalDocuments: items.length,
        documentsThisWeek: items.filter((item) => new Date(item.createdAt) >= since).length,
        indexedCount: indexed.length,
        indexedPercent: items.length ? Math.round((indexed.length / items.length) * 100) : 0,
        knowledgeSizeBytes,
        ragQueries,
        ragQueriesThisWeek,
        contentCategories: enabledPillars.length,
      },
      tabs: {
        all: items.length,
        uploads: items.filter((item) => item.origin === "upload").length,
        web: items.filter((item) => item.origin === "web").length,
        policies: items.filter((item) => item.policy).length,
      },
      rag: {
        chunkSize: settings.rag?.chunkSize ?? 900,
        chunkOverlap: settings.rag?.chunkOverlap ?? 150,
        topK: settings.rag?.topK ?? 6,
        embeddingModel: getEnv().EMBEDDING_MODEL,
        indexedDocuments: indexed.length,
        chunks: indexed.reduce((sum, item) => sum + item.chunkCount, 0),
      },
    });
  });
}

export async function POST(request: Request) {
  return withClient(
    request,
    async (client) => {
      const clientId = String(client._id);
      const contentType = request.headers.get("content-type") ?? "";

      if (contentType.includes("application/json")) {
        const body = z
          .object({
            action: z.literal("ingest-url"),
            url: z.string().trim().url(),
            title: z.string().trim().max(160).optional(),
            category: z.string().trim().max(80).optional(),
          })
          .parse(await request.json());
        try {
          await assertSafeUrl(body.url);
        } catch (error) {
          throw asUserError(error, "That URL is not allowed.");
        }
        try {
          const fetched = await fetchReadableDocument(body.url);
          const result = await ingestKnowledgeDocument({
            clientId,
            title: body.title || fetched.title,
            text: fetched.text,
            documentType: "web",
            publisher: new URL(fetched.finalUrl).hostname.replace(/^www\./, ""),
            sourceUrl: fetched.finalUrl,
            category: body.category || "reference",
            byteSize: Buffer.byteLength(fetched.text),
          });
          await writeAuditLog({
            actorType: "user",
            action: "knowledge.ingest",
            resourceType: "knowledge",
            resourceId: String(result.document._id),
            details: { origin: "web", url: fetched.finalUrl },
          });
          return jsonOk(result, result.duplicate ? 200 : 201);
        } catch (error) {
          throw asUserError(error, "The page could not be ingested.");
        }
      }

      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) return jsonError("File is required", 400);
      const buffer = Buffer.from(await file.arrayBuffer());
      try {
        assertSafeUpload(file.name, file.type, buffer.byteLength, getEnv().MAX_UPLOAD_BYTES);
        const extracted = await extractTextFromUpload(file.name, buffer);
        const sourceUrl = String(form.get("sourceUrl") || "").trim();
        if (sourceUrl) {
          try {
            await assertSafeUrl(sourceUrl);
          } catch (error) {
            throw asUserError(error, "That source URL is not allowed.");
          }
        }
        const result = await ingestKnowledgeDocument({
          clientId,
          title: String(form.get("title") || file.name),
          text: extracted.text,
          documentType: extracted.documentType,
          publisher: String(form.get("publisher") || "Upload"),
          sourceUrl: sourceUrl || undefined,
          category: String(form.get("category") || "reference"),
          originalFilename: file.name,
          mimeType: file.type,
          byteSize: buffer.byteLength,
        });
        await writeAuditLog({
          actorType: "user",
          action: "knowledge.ingest",
          resourceType: "knowledge",
          resourceId: String(result.document._id),
          details: { origin: "upload", filename: file.name },
        });
        return jsonOk(result, result.duplicate ? 200 : 201);
      } catch (error) {
        throw asUserError(error, "The document could not be indexed.");
      }
    },
    { mutate: true, limit: 20 },
  );
}

export async function PATCH(request: Request) {
  return withClient(
    request,
    async () => {
      const body = z
        .object({
          rag: z.object({
            chunkSize: z.number().int().min(200).max(4000),
            chunkOverlap: z.number().int().min(0).max(1000),
            topK: z.number().int().min(1).max(20),
          }),
        })
        .parse(await request.json());
      if (body.rag.chunkOverlap >= body.rag.chunkSize) {
        throw new UserError("Chunk overlap must be smaller than chunk size.");
      }
      await SystemSettings.updateOne({ key: "default" }, { $set: { rag: body.rag } }, { upsert: true });
      return jsonOk(body.rag);
    },
    { mutate: true },
  );
}

export async function DELETE(request: Request) {
  return withClient(
    request,
    async (client) => {
      const id = new URL(request.url).searchParams.get("id");
      if (!id) throw new UserError("Choose a document to remove.");
      if (!Types.ObjectId.isValid(id)) throw new UserError("Document not found.", 404);
      const document = await KnowledgeDocument.findOneAndDelete({ _id: id, clientId: client._id });
      if (!document) throw new UserError("Document not found.", 404);
      await ResearchDocument.deleteMany({ clientId: client._id, knowledgeDocumentId: document._id });
      await writeAuditLog({
        actorType: "user",
        action: "knowledge.delete",
        resourceType: "knowledge",
        resourceId: String(document._id),
      });
      return jsonOk({ deleted: true });
    },
    { mutate: true },
  );
}
