import { Schema, model, models, type InferSchemaType } from "mongoose";

const editorialFeedbackSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    draftId: { type: Schema.Types.ObjectId, ref: "ContentDraft", required: true, index: true },
    originalContent: { type: String, required: true },
    revisionInstructions: { type: String, required: true },
    revisedContent: { type: String },
    error: { type: String },
    reviewerFeedback: { type: String },
    administratorId: { type: Schema.Types.ObjectId },
    telegramUserId: { type: String },
    status: {
      type: String,
      enum: ["requested", "processing", "completed", "failed"],
      default: "requested",
    },
  },
  { timestamps: true, collection: "editorial_feedback" },
);

export type EditorialFeedbackDocument = InferSchemaType<typeof editorialFeedbackSchema> & {
  _id: Schema.Types.ObjectId;
};

export const EditorialFeedback = models.EditorialFeedback || model("EditorialFeedback", editorialFeedbackSchema);
