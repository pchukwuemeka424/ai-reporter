import { Schema, model, models } from "mongoose";

const automationJobSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    kind: {
      type: String,
      enum: ["research", "generatePosts", "generateNewsletter", "sendPosts", "sendNewsletter"],
      required: true,
    },
    clientId: { type: String, index: true },
    date: { type: String, required: true, index: true },
    scheduledFor: { type: Date, required: true },
    manual: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ["queued", "running", "waiting", "completed", "failed", "skipped"],
      default: "queued",
      index: true,
    },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date },
    leaseUntil: { type: Date },
    leaseToken: { type: String },
    startedAt: { type: Date },
    completedAt: { type: Date },
    result: { type: String },
    error: { type: String },
    workflowRunId: { type: String },
    scheduledJobId: { type: String },
  },
  { timestamps: true, collection: "automation_jobs" },
);
automationJobSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 });

const deliverySchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    clientId: { type: String, required: true, index: true },
    date: { type: String, required: true },
    kind: { type: String, enum: ["post", "newsletter", "notice"], required: true },
    contentId: { type: String, required: true },
    recipient: { type: String, required: true },
    title: { type: String, default: "" },
    status: { type: String, enum: ["pending", "sending", "sent", "failed"], default: "pending" },
    attempts: { type: Number, default: 0 },
    sentParts: { type: Number, default: 0 },
    messageIds: { type: [Number], default: [] },
    sentAt: { type: Date },
    error: { type: String },
    leaseUntil: { type: Date },
  },
  { timestamps: true, collection: "automation_deliveries" },
);

const newsletterSchema = new Schema(
  {
    clientId: { type: String, required: true, index: true },
    date: { type: String, required: true },
    key: { type: String, required: true, unique: true },
    workflowRunId: { type: String },
    title: { type: String, required: true },
    stories: {
      type: [
        new Schema(
          {
            title: String,
            summary: String,
            whyItMatters: String,
            url: String,
            publisher: String,
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    model: String,
    provider: String,
    costUsd: { type: Number, default: 0 },
    sentAt: { type: Date },
  },
  { timestamps: true, collection: "newsletters" },
);

export const AutomationJob = models.AutomationJob || model("AutomationJob", automationJobSchema);
export const AutomationDelivery = models.AutomationDelivery || model("AutomationDelivery", deliverySchema);
export const Newsletter = models.Newsletter || model("Newsletter", newsletterSchema);
