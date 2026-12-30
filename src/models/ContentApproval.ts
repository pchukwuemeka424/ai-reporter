import { Schema, model, models, type InferSchemaType } from "mongoose";

const contentApprovalSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    contentId: { type: Schema.Types.ObjectId, ref: "ContentDraft", required: true, index: true },
    platform: { type: String, enum: ["facebook", "linkedin"] },
    platforms: { type: [String], default: undefined },
    source: { type: String, enum: ["telegram", "dashboard"] },
    administratorId: { type: Schema.Types.ObjectId },
    telegramUserId: { type: String },
    decision: {
      type: String,
      enum: ["approve", "edit", "regenerate", "reject", "view_sources", "delete"],
      required: true,
    },
    notes: { type: String },
    callbackNonce: { type: String, index: true },
    timestamp: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true, collection: "content_approvals" },
);

contentApprovalSchema.index({ contentId: 1, timestamp: -1 });

export type ContentApprovalDocument = InferSchemaType<typeof contentApprovalSchema> & {
  _id: Schema.Types.ObjectId;
};

export const ContentApproval = models.ContentApproval || model("ContentApproval", contentApprovalSchema);
