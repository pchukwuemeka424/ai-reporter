import mongoose, { Schema, model, models, type InferSchemaType } from "mongoose";
import { DEFAULT_AUDIENCE, DEFAULT_BRAND_VOICE, DEFAULT_REGION, DEFAULT_TECHNICAL_DEPTH } from "@/config/defaults";

const systemSettingsSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, default: "default" },
    timezone: { type: String, default: "Europe/London" },
    dailyHour: { type: Number, default: 6 },
    dailyMinute: { type: Number, default: 0 },
    dailyTopicCount: { type: Number, default: 1 },
    topicRepeatDays: { type: Number, default: 90 },
    qualityMinimumScore: { type: Number, default: 80 },
    maxRevisionAttempts: { type: Number, default: 3 },
    publishingPaused: { type: Boolean, default: false },
    automation: { type: Schema.Types.Mixed, default: undefined },
    writingTone: { type: String, default: DEFAULT_BRAND_VOICE },
    audience: { type: String, default: DEFAULT_AUDIENCE },
    technicalDepth: { type: String, default: DEFAULT_TECHNICAL_DEPTH },
    postLength: { type: String, default: "medium" },
    regionalRelevance: { type: String, default: DEFAULT_REGION },
    hashtagPreferences: { type: [String], default: [] },
    appName: { type: String, default: "AI Risk Desk" },
    logo: {
      data: { type: Buffer },
      mimeType: { type: String },
      updatedAt: { type: Date },
    },
    mail: {
      provider: { type: String, enum: ["smtp", "resend"], default: "smtp" },
      fromEmail: { type: String, default: "" },
      fromName: { type: String, default: "" },
      smtpHost: { type: String, default: "" },
      smtpPort: { type: Number, default: 587 },
      smtpSecure: { type: Boolean, default: false },
      smtpUsername: { type: String, default: "" },
      emailApprovedCopy: { type: Boolean, default: false },
      approvalCopyEmail: { type: String, default: "" },
    },
    llm: {
      defaultProvider: { type: String, default: "openrouter" },
      researchModel: { type: String },
      analysisModel: { type: String },
      writingModel: { type: String },
      factCheckingModel: { type: String },
      editorialModel: { type: String },
      fallbackModel: { type: String },
      agentModels: { type: Schema.Types.Mixed, default: {} },
      customName: { type: String, default: "" },
      customBaseUrl: { type: String, default: "" },
    },
    /** One-time changes already applied to this install. */
    appliedRollouts: { type: [String], default: [] },
    telegramAuthorizedUserIds: { type: [String], default: [] },
    encryptedSecrets: {
      openrouterApiKey: String,
      openaiApiKey: String,
      anthropicApiKey: String,
      cheapinferenceApiKey: String,
      customApiKey: String,
      telegramBotToken: String,
      smtpPassword: String,
      resendApiKey: String,
    },
    rag: {
      chunkSize: { type: Number, default: 900 },
      chunkOverlap: { type: Number, default: 150 },
      topK: { type: Number, default: 6 },
    },
  },
  { timestamps: true, collection: "system_settings" },
);

export type SystemSettingsDocument = InferSchemaType<typeof systemSettingsSchema> & {
  _id: Schema.Types.ObjectId;
};

if (
  models.SystemSettings &&
  (!models.SystemSettings.schema.path("appName") ||
    !models.SystemSettings.schema.path("encryptedSecrets.cheapinferenceApiKey") ||
    !models.SystemSettings.schema.path("telegramAuthorizedUserIds") ||
    !models.SystemSettings.schema.path("appliedRollouts") ||
    !models.SystemSettings.schema.path("llm.customBaseUrl") ||
    !models.SystemSettings.schema.path("llm.agentModels") ||
    !models.SystemSettings.schema.path("automation"))
) {
  mongoose.deleteModel("SystemSettings");
}

export const SystemSettings = models.SystemSettings || model("SystemSettings", systemSettingsSchema);
