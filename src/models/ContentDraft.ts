import { Schema, model, models, type InferSchemaType } from "mongoose";

const qualitySchema = new Schema(
  {
    factualAccuracy: Number,
    timeliness: Number,
    engagement: Number,
    originality: Number,
    clarity: Number,
    sourceQuality: Number,
    total: Number,
    writingScore: Number,
    grammarIssues: { type: [String], default: undefined },
    writingIssues: { type: [String], default: undefined },
  },
  { _id: false },
);

const contentDraftSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    topicId: { type: Schema.Types.ObjectId, ref: "Topic", required: true, index: true },
    workflowRunId: { type: Schema.Types.ObjectId, ref: "WorkflowRun", index: true },
    platform: { type: String, enum: ["facebook", "linkedin"], required: true, index: true },
    title: { type: String },
    fullContent: { type: String, required: true },
    hashtags: { type: [String], default: [] },
    sourceReferences: {
      type: [
        {
          url: String,
          title: String,
          publisher: String,
        },
      ],
      default: [],
    },
    qualityScores: { type: qualitySchema },
    scoring: {
      type: new Schema(
        {
          scoredAt: Date,
          notes: String,
          outdated: Boolean,
          editedAt: Date,
          requested: Boolean,
          error: String,
          attempts: { type: Number, default: 0 },
          retryAfter: Date,
          lockId: String,
          lockUntil: Date,
        },
        { _id: false },
      ),
      default: undefined,
    },
    improvement: {
      type: new Schema(
        {
          id: String,
          status: { type: String, enum: ["running", "completed", "failed"] },
          expiresAt: Date,
          message: String,
          resultDraftId: { type: Schema.Types.ObjectId, ref: "ContentDraft" },
        },
        { _id: false },
      ),
      default: undefined,
    },
    improvementFrom: {
      type: new Schema({ writingScore: Number }, { _id: false }),
      default: undefined,
    },
    revisionNumber: { type: Number, default: 1 },
    status: {
      type: String,
      enum: [
        "generating",
        "pending_review",
        "fact_check_failed",
        "safety_failed",
        "quality_failed",
        "pending_approval",
        "approved",
        "rejected",
        "revision_requested",
        "regenerating",
        "manually_published",
        "published",
      ],
      default: "generating",
      index: true,
    },
    factCheckPassed: { type: Boolean, default: false },
    safetyPassed: { type: Boolean, default: false },
    editorialNotes: { type: String, default: "" },
    researchDate: { type: Date, default: Date.now },
    approvedAt: { type: Date },
    /** Hash of the exact text that was approved. Publishing refuses any other text. */
    approvedContentHash: { type: String },
    approvedBy: { type: Schema.Types.ObjectId },
    publishedAt: { type: Date },
    publishedPlatform: { type: String },
    telegramMessageId: { type: Number },
    telegramMessages: {
      type: [
        new Schema(
          {
            chatId: { type: String, required: true },
            messageId: { type: Number, required: true },
            contentHash: { type: String },
          },
          { _id: false },
        ),
      ],
      default: undefined,
    },
    parentDraftId: { type: Schema.Types.ObjectId, ref: "ContentDraft" },
  },
  { timestamps: true, collection: "content_drafts" },
);

contentDraftSchema.index({ topicId: 1, platform: 1, revisionNumber: 1 }, { unique: true });
contentDraftSchema.index({ status: 1, createdAt: -1 });

export type ContentDraftDocument = InferSchemaType<typeof contentDraftSchema> & {
  _id: Schema.Types.ObjectId;
};

export const ContentDraft = models.ContentDraft || model("ContentDraft", contentDraftSchema);
