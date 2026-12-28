import { Schema, model, models, type InferSchemaType } from "mongoose";

const agentRunSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, ref: "Client", index: true },
    agentName: { type: String, required: true, index: true },
    executionId: { type: String, required: true, unique: true },
    workflowRunId: { type: Schema.Types.ObjectId, ref: "WorkflowRun", index: true },
    task: { type: String, required: true },
    model: { type: String },
    provider: { type: String },
    tokenUsage: {
      promptTokens: { type: Number, default: 0 },
      completionTokens: { type: Number, default: 0 },
      totalTokens: { type: Number, default: 0 },
    },
    estimatedCostUsd: { type: Number, default: 0 },
    costTracked: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ["queued", "running", "completed", "failed", "timeout"],
      default: "queued",
      index: true,
    },
    startedAt: { type: Date },
    completedAt: { type: Date },
    durationMs: { type: Number },
    error: { type: String },
    retryCount: { type: Number, default: 0 },
    retryHistory: {
      type: [
        {
          at: Date,
          error: String,
        },
      ],
      default: [],
    },
    inputSummary: { type: String },
    automated: { type: Boolean, default: false },
    outputSummary: { type: String },
  },
  { timestamps: true, collection: "agent_runs" },
);

agentRunSchema.index({ createdAt: -1 });

export type AgentRunDocument = InferSchemaType<typeof agentRunSchema> & {
  _id: Schema.Types.ObjectId;
};

export const AgentRun = models.AgentRun || model("AgentRun", agentRunSchema);
