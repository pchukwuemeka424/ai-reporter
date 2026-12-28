import { Schema, model, models, type InferSchemaType } from "mongoose";
import { DEFAULT_BRAND_VOICE, DEFAULT_COUNTRY } from "@/config/defaults";

const postingSlotSchema = new Schema(
  {
    platform: { type: String, enum: ["facebook", "linkedin"] },
    /** 0 is Sunday, matching Date.getDay(). */
    weekday: { type: Number, min: 0, max: 6, required: true },
    time: { type: String, required: true },
  },
  { _id: false },
);

const clientSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true },
    timezone: { type: String, default: "Europe/London" },
    brandVoice: { type: String, default: DEFAULT_BRAND_VOICE },
    audience: { type: String, default: "business leaders, security-aware professionals, parents, and educators" },
    bannedPhrases: { type: [String], default: [] },
    callToAction: { type: String, default: "" },
    /** Empty means every enabled agency pillar. */
    pillarKeys: { type: [String], default: [] },
    platforms: {
      type: [{ type: String, enum: ["facebook", "linkedin"] }],
      default: ["facebook", "linkedin"],
    },
    postingSlots: { type: [postingSlotSchema], default: [] },
    /** Telegram user IDs allowed to approve this client's drafts. */
    approvers: { type: [String], default: [] },
    active: { type: Boolean, default: true, index: true },
    generationHour: { type: Number, default: 6, min: 0, max: 23 },
    generationMinute: { type: Number, default: 0, min: 0, max: 59 },
    dailyTopicCount: { type: Number, default: 1, min: 1, max: 5 },
    topicRepeatDays: { type: Number, default: 90 },
    regionalRelevance: { type: String, default: DEFAULT_COUNTRY },
    technicalDepth: { type: String, enum: ["accessible", "balanced", "technical"], default: "accessible" },
    postLength: { type: String, enum: ["short", "medium", "long"], default: "medium" },
    hashtags: { type: [String], default: ["#AISecurity", "#DeepfakeAwareness", "#OnlineSafety"] },
    qualityMinimumScore: { type: Number, default: 80 },
    publishingPaused: { type: Boolean, default: false },
    monthlyFee: { type: Number, min: 0 },
  },
  { timestamps: true, collection: "clients" },
);

export type ClientDocument = InferSchemaType<typeof clientSchema> & { _id: Schema.Types.ObjectId };

export const Client = models.Client || model("Client", clientSchema);
