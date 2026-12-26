import { Schema, model, models, type InferSchemaType } from "mongoose";

const signOffLinkSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    draftId: { type: Schema.Types.ObjectId, ref: "ContentDraft", required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
    decidedAt: { type: Date },
    decision: { type: String, enum: ["approve", "comment"] },
    comment: { type: String },
  },
  { timestamps: true, collection: "sign_off_links" },
);

export type SignOffLinkDocument = InferSchemaType<typeof signOffLinkSchema> & {
  _id: Schema.Types.ObjectId;
};

export const SignOffLink = models.SignOffLink || model("SignOffLink", signOffLinkSchema);
