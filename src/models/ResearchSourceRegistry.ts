import { Schema, model, models, type InferSchemaType } from "mongoose";

const researchSourceRegistrySchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    publisher: { type: String, required: true },
    type: { type: String, enum: ["nvd", "cisa-kev", "rss", "html"], required: true },
    url: { type: String, required: true },
    reliability: {
      type: String,
      enum: ["primary", "official", "reputable", "secondary", "unverified"],
      default: "reputable",
    },
    enabled: { type: Boolean, default: true, index: true },
    lastFetchedAt: { type: Date },
    lastError: { type: String },
  },
  { timestamps: true, collection: "research_source_registry" },
);

export type ResearchSourceRegistryDocument = InferSchemaType<typeof researchSourceRegistrySchema> & {
  _id: Schema.Types.ObjectId;
};

export const ResearchSourceRegistry = models.ResearchSourceRegistry || model("ResearchSourceRegistry", researchSourceRegistrySchema);
