import { Schema, model, models, type InferSchemaType } from "mongoose";

const workflowRunSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    executionId: { type: String, required: true, unique: true },
    type: {
      type: String,
      enum: ["daily-content", "content-revision", "research-ingestion", "manual-rerun", "manual-topic", "newsletter"],
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ["queued", "running", "completed", "failed", "cancelled"],
      default: "queued",
      index: true,
    },
    timezone: { type: String, required: true },
    scheduledFor: { type: Date },
    startedAt: { type: Date },
    completedAt: { type: Date },
    currentStage: { type: String },
    stages: {
      type: [
        {
          name: String,
          status: String,
          startedAt: Date,
          completedAt: Date,
          error: String,
        },
      ],
      default: [],
    },
    topicIds: [{ type: Schema.Types.ObjectId, ref: "Topic" }],
    draftIds: [{ type: Schema.Types.ObjectId, ref: "ContentDraft" }],
    error: { type: String },
    estimatedCostUsd: { type: Number, default: 0 },
    correlationId: { type: String, index: true },
    triggeredBy: { type: String, default: "cron" },
  },
  { timestamps: true, collection: "workflow_runs" },
);

export type WorkflowRunDocument = InferSchemaType<typeof workflowRunSchema> & {
  _id: Schema.Types.ObjectId;
};

export const WorkflowRun = models.WorkflowRun || model("WorkflowRun", workflowRunSchema);
