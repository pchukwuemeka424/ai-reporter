import { Schema, model, models, type InferSchemaType } from "mongoose";

const telegramNonceSchema = new Schema(
  {
    nonce: { type: String, required: true, unique: true },
    draftId: { type: Schema.Types.ObjectId, ref: "ContentDraft", required: true },
    action: { type: String, required: true },
    telegramUserId: { type: String, required: true },
    contentHash: { type: String },
    /** The post status the button was issued for. */
    status: { type: String },
    usedAt: { type: Date },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, collection: "telegram_nonces" },
);

telegramNonceSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type TelegramNonceDocument = InferSchemaType<typeof telegramNonceSchema> & {
  _id: Schema.Types.ObjectId;
};

export const TelegramNonce = models.TelegramNonce || model("TelegramNonce", telegramNonceSchema);
