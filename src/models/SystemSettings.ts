import { Schema, model, models, type InferSchemaType } from "mongoose";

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
    writingTone: { type: String, default: "professional-educational" },
    audience: { type: String, default: "business leaders and everyday users" },
    technicalDepth: { type: String, default: "accessible" },
    postLength: { type: String, default: "medium" },
    regionalRelevance: { type: String, default: "global" },
    hashtagPreferences: { type: [String], default: ["#CyberSecurity", "#AI", "#DataProtection"] },
    llm: {
      defaultProvider: { type: String, default: "openrouter" },
      researchModel: { type: String },
      analysisModel: { type: String },
      writingModel: { type: String },
      factCheckingModel: { type: String },
      editorialModel: { type: String },
      fallbackModel: { type: String },
      embeddingModel: { type: String },
    },
    encryptedSecrets: {
      openrouterApiKey: String,
      openaiApiKey: String,
      anthropicApiKey: String,
      telegramBotToken: String,
    },
    telegramAuthorizedUserIds: { type: [String], default: [] },
    notificationsEnabled: { type: Boolean, default: true },
    rag: {
      chunkSize: { type: Number, default: 900 },
      chunkOverlap: { type: Number, default: 150 },
      topK: { type: Number, default: 6 },
    },
    researchSources: {
      type: [
        new Schema(
          {
            key: String,
            name: String,
            publisher: String,
            type: String,
            url: String,
            reliability: String,
            enabled: Boolean,
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true, collection: "system_settings" },
);

export type SystemSettingsDocument = InferSchemaType<typeof systemSettingsSchema> & {
  _id: Schema.Types.ObjectId;
};

export const SystemSettings = models.SystemSettings || model("SystemSettings", systemSettingsSchema);
