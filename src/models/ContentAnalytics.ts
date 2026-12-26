import { Schema, model, models, type InferSchemaType } from "mongoose";

const contentAnalyticsSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    draftId: { type: Schema.Types.ObjectId, ref: "ContentDraft", required: true, index: true },
    platform: { type: String, enum: ["facebook", "linkedin"], required: true, index: true },
    publishedAt: { type: Date, required: true },
    reactions: { type: Number, default: 0 },
    comments: { type: Number, default: 0 },
    shares: { type: Number, default: 0 },
    impressions: { type: Number, default: 0 },
    reach: { type: Number, default: 0 },
    engagementRate: { type: Number, default: 0 },
    notes: { type: String },
    recordedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, collection: "content_analytics" },
);

contentAnalyticsSchema.index({ platform: 1, publishedAt: -1 });

export type ContentAnalyticsDocument = InferSchemaType<typeof contentAnalyticsSchema> & {
  _id: Schema.Types.ObjectId;
};

export const ContentAnalytics = models.ContentAnalytics || model("ContentAnalytics", contentAnalyticsSchema);
