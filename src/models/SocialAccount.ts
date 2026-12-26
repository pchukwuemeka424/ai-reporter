import { Schema, model, models, type InferSchemaType } from "mongoose";

const socialAccountSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    platform: { type: String, enum: ["facebook", "linkedin"], required: true },
    pageId: { type: String, required: true },
    pageName: { type: String, required: true },
    encryptedAccessToken: { type: String, required: true },
    encryptedRefreshToken: { type: String },
    expiresAt: { type: Date },
    connectedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, collection: "social_accounts" },
);

socialAccountSchema.index({ clientId: 1, platform: 1 }, { unique: true });

export type SocialAccountDocument = InferSchemaType<typeof socialAccountSchema> & {
  _id: Schema.Types.ObjectId;
};

export const SocialAccount = models.SocialAccount || model("SocialAccount", socialAccountSchema);
