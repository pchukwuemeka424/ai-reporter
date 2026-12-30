import { Schema, model, models, type InferSchemaType } from "mongoose";

const publicationSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    draftId: { type: Schema.Types.ObjectId, ref: "ContentDraft", required: true },
    platform: { type: String, enum: ["facebook", "linkedin"], required: true },
    scheduledFor: { type: Date, required: true, index: true },
    status: {
      type: String,
      enum: ["scheduled", "publishing", "published", "failed", "needs_attention", "cancelled"],
      default: "scheduled",
      index: true,
    },
    method: { type: String, enum: ["api", "manual"], default: "api" },
    contentHash: { type: String, required: true },
    externalPostId: { type: String },
    externalUrl: { type: String },
    error: { type: String },
    claimedAt: { type: Date },
    publishedAt: { type: Date },
  },
  { timestamps: true, collection: "publications" },
);

publicationSchema.index({ draftId: 1, platform: 1 }, { unique: true });
publicationSchema.index({ status: 1, scheduledFor: 1 });

export type PublicationDocument = InferSchemaType<typeof publicationSchema> & {
  _id: Schema.Types.ObjectId;
};

export const Publication = models.Publication || model("Publication", publicationSchema);
