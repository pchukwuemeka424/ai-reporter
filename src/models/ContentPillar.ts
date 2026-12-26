import { Schema, model, models, type InferSchemaType } from "mongoose";

const contentPillarSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true },
    description: { type: String, required: true },
    topics: { type: [String], default: [] },
    enabled: { type: Boolean, default: true, index: true },
  },
  { timestamps: true, collection: "content_pillars" },
);

export type ContentPillarDocument = InferSchemaType<typeof contentPillarSchema> & {
  _id: Schema.Types.ObjectId;
};

export const ContentPillar = models.ContentPillar || model("ContentPillar", contentPillarSchema);
