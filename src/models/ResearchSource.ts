import { Schema, model, models, type InferSchemaType } from "mongoose";

const researchSourceSchema = new Schema(
  {
    url: { type: String, required: true, index: true },
    canonicalUrl: { type: String, index: true },
    publisher: { type: String, required: true, index: true },
    title: { type: String, required: true },
    sourceKey: { type: String, index: true },
    retrievedAt: { type: Date, required: true, default: Date.now, index: true },
    publishedAt: { type: Date },
    extractedContent: { type: String, default: "" },
    contentHash: { type: String },
    verificationStatus: {
      type: String,
      enum: ["unverified", "verified", "conflicted", "failed"],
      default: "unverified",
      index: true,
    },
    reliability: {
      type: String,
      enum: ["primary", "official", "reputable", "secondary", "unverified"],
      default: "unverified",
    },
    claimsSupported: { type: [String], default: [] },
    cveIds: { type: [String], default: [], index: true },
    lastSeenAt: { type: Date, index: true },
    fetchError: { type: String },
    workflowRunId: { type: Schema.Types.ObjectId, ref: "WorkflowRun", index: true },
  },
  { timestamps: true, collection: "research_sources" },
);

researchSourceSchema.index({ url: 1, retrievedAt: -1 });
researchSourceSchema.index({ contentHash: 1 }, { unique: true, sparse: true });

export type ResearchSourceDocument = InferSchemaType<typeof researchSourceSchema> & {
  _id: Schema.Types.ObjectId;
};

export const ResearchSource = models.ResearchSource || model("ResearchSource", researchSourceSchema);
