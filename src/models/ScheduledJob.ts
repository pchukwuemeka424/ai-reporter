import { Schema, model, models, type InferSchemaType } from "mongoose";

const scheduledJobSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    jobKey: { type: String, required: true, unique: true },
    jobType: { type: String, enum: ["daily-content", "manual-rerun", "manual-topic", "revision"], required: true },
    executionDate: { type: String, required: true, index: true },
    timezone: { type: String, required: true },
    status: {
      type: String,
      enum: ["queued", "running", "completed", "failed", "dead_letter"],
      default: "queued",
      index: true,
    },
    retryCount: { type: Number, default: 0 },
    /** Explicit retries a person requested for this date. */
    manualRetries: { type: Number, default: 0 },
    leaseToken: { type: String },
    leaseUntil: { type: Date },
    draftId: { type: Schema.Types.ObjectId, ref: "ContentDraft" },
    bullJobId: { type: String },
    /** Topics already drafted by this job, so a retry does not produce extra posts. */
    topicIds: { type: [{ type: Schema.Types.ObjectId, ref: "Topic" }], default: [] },
    workflowRunId: { type: Schema.Types.ObjectId, ref: "WorkflowRun" },
    error: { type: String },
    startedAt: { type: Date },
    completedAt: { type: Date },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true, collection: "scheduled_jobs" },
);

scheduledJobSchema.index({ executionDate: 1, jobType: 1 });

export type ScheduledJobDocument = InferSchemaType<typeof scheduledJobSchema> & {
  _id: Schema.Types.ObjectId;
};

export const ScheduledJob = models.ScheduledJob || model("ScheduledJob", scheduledJobSchema);
