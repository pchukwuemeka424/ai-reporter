import { Schema, model, models, type InferSchemaType } from "mongoose";

const researchDocumentSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    knowledgeDocumentId: {
      type: Schema.Types.ObjectId,
      ref: "KnowledgeDocument",
      required: true,
      index: true,
    },
    chunkIndex: { type: Number, required: true },
    text: { type: String, required: true },
    embedding: { type: [Number], default: [] },
    embeddingModel: { type: String, required: true },
    title: { type: String, required: true },
    publisher: { type: String },
    sourceUrl: { type: String },
    documentType: { type: String, index: true },
    category: { type: String, index: true },
    publishedAt: { type: Date },
    retrievedAt: { type: Date, default: Date.now },
    contentHash: { type: String, required: true, index: true },
  },
  { timestamps: true, collection: "research_documents" },
);

researchDocumentSchema.index({ knowledgeDocumentId: 1, chunkIndex: 1 }, { unique: true });
researchDocumentSchema.index({ category: 1, documentType: 1 });

export type ResearchDocumentChunk = InferSchemaType<typeof researchDocumentSchema> & {
  _id: Schema.Types.ObjectId;
};

export const ResearchDocument = models.ResearchDocument || model("ResearchDocument", researchDocumentSchema);
