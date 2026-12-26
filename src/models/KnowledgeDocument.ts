import { Schema, model, models, type InferSchemaType } from "mongoose";

const knowledgeDocumentSchema = new Schema(
  {
    title: { type: String, required: true },
    publisher: { type: String, default: "Internal" },
    sourceUrl: { type: String },
    documentType: {
      type: String,
      enum: ["pdf", "docx", "txt", "markdown", "web", "advisory", "guideline", "publication"],
      required: true,
    },
    publishedAt: { type: Date },
    retrievedAt: { type: Date, default: Date.now },
    category: { type: String, index: true },
    embeddingModel: { type: String },
    contentHash: { type: String, required: true, unique: true },
    indexingStatus: {
      type: String,
      enum: ["pending", "processing", "indexed", "failed"],
      default: "pending",
      index: true,
    },
    indexingError: { type: String },
    chunkCount: { type: Number, default: 0 },
    originalFilename: { type: String },
    mimeType: { type: String },
    byteSize: { type: Number },
  },
  { timestamps: true, collection: "knowledge_documents" },
);

export type KnowledgeDocumentRecord = InferSchemaType<typeof knowledgeDocumentSchema> & {
  _id: Schema.Types.ObjectId;
};

export const KnowledgeDocument = models.KnowledgeDocument || model("KnowledgeDocument", knowledgeDocumentSchema);
