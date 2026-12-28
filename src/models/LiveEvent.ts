import { Schema, model, models } from "mongoose";

const liveEventSchema = new Schema(
  {
    clientId: { type: String, index: true },
    workflowRunId: { type: String, index: true },
    executionId: String,
    from: String,
    to: { type: String, required: true },
    status: { type: String, enum: ["running", "completed", "failed", "skipped", "paused", "waiting"], required: true },
    workflowType: String,
    topic: String,
    platform: String,
    summary: { type: String, default: "" },
    model: String,
    durationMs: Number,
    costUsd: Number,
    error: String,
    createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 30 },
  },
  { collection: "live_events", versionKey: false },
);

liveEventSchema.index({ clientId: 1, createdAt: -1 });

export const LiveEventModel = models.LiveEvent || model("LiveEvent", liveEventSchema);
