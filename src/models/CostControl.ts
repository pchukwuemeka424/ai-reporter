import { Schema, model, models } from "mongoose";

const costControlSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    settings: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: true, collection: "cost_controls", minimize: false },
);

const llmUsageSchema = new Schema(
  {
    agentName: { type: String, required: true, index: true },
    executionId: { type: String, index: true },
    model: { type: String, required: true },
    provider: { type: String, required: true },
    automated: { type: Boolean, default: false },
    costUsd: { type: Number, required: true, default: 0 },
    status: { type: String, enum: ["reserved", "settled"], required: true },
    leaseUntil: { type: Date },
    promptTokens: { type: Number, default: 0 },
    completionTokens: { type: Number, default: 0 },
  },
  { timestamps: true, collection: "llm_usage" },
);

llmUsageSchema.index({ createdAt: -1 });
llmUsageSchema.index({ status: 1, leaseUntil: 1 });

export const CostControl = models.CostControl || model("CostControl", costControlSchema);
export const LlmUsage = models.LlmUsage || model("LlmUsage", llmUsageSchema);
