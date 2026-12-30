import mongoose, { Schema, model, models, type InferSchemaType } from "mongoose";
import { fingerprintPostText } from "@/lib/content/post-text";
import { dailyKeyFor, postPlatforms, statesFor } from "@/lib/content/post-state";

const qualitySchema = new Schema(
  {
    factualAccuracy: Number,
    timeliness: Number,
    engagement: Number,
    originality: Number,
    clarity: Number,
    sourceQuality: Number,
    depth: Number,
    total: Number,
    writingScore: Number,
    grammarIssues: { type: [String], default: undefined },
    writingIssues: { type: [String], default: undefined },
  },
  { _id: false },
);

const revisionSchema = new Schema(
  {
    revisionNumber: Number,
    title: String,
    fullContent: String,
    status: String,
    writingScore: Number,
    qualityTotal: Number,
    replacedAt: Date,
    createdAt: Date,
  },
  { _id: false },
);

const contentDraftSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    topicId: { type: Schema.Types.ObjectId, ref: "Topic", required: true, index: true },
    workflowRunId: { type: Schema.Types.ObjectId, ref: "WorkflowRun", index: true },
    /** Legacy single platform. New posts use `platforms`. */
    platform: { type: String, enum: ["facebook", "linkedin"], index: true },
    platforms: { type: [{ type: String, enum: ["facebook", "linkedin"] }], default: undefined },
    /** Calendar date of this post, YYYY-MM-DD. */
    scheduledDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    /** `${clientId}:${scheduledDate}` while the post occupies that date. */
    dailyKey: { type: String },
    contentFingerprint: { type: String },
    embedding: { type: [Number], default: undefined, select: false },
    embeddingModel: { type: String },
    structure: {
      type: new Schema({ format: String, opening: String, closing: String }, { _id: false }),
      default: undefined,
    },
    editorialVersion: { type: Number },
    /** Regional references this topic genuinely requires. */
    allowedRegions: { type: [String], default: undefined },
    revisions: { type: [revisionSchema], default: undefined },
    generationStatus: { type: String, enum: ["generating", "completed", "failed"] },
    approvalStatus: { type: String, enum: ["pending", "approved", "rejected"] },
    approvalSource: { type: String, enum: ["telegram", "dashboard"] },
    publishingStatus: { type: String, enum: ["scheduled", "published", "failed", "cancelled"] },
    error: { type: String },
    deletedAt: { type: Date },
    /** Held while a network request is in flight, so the post cannot be deleted or edited. */
    publishLockUntil: { type: Date },
    /** The status to restore if a requested revision fails. */
    revisionFrom: { type: String },
    revisionRequestedAt: { type: Date },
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

contentDraftSchema.index({ dailyKey: 1 }, { unique: true, partialFilterExpression: { dailyKey: { $type: "string" } } });
contentDraftSchema.index(
  { clientId: 1, contentFingerprint: 1 },
  { unique: true, partialFilterExpression: { contentFingerprint: { $type: "string" } } },
);
contentDraftSchema.index({ clientId: 1, scheduledDate: 1 });
contentDraftSchema.index({ clientId: 1, approvalStatus: 1 });
contentDraftSchema.index({ status: 1, createdAt: -1 });

contentDraftSchema.pre("validate", function () {
  if (this.isNew) {
    if (!this.scheduledDate) this.scheduledDate = new Date().toISOString().slice(0, 10);
    if (!this.deletedAt && this.clientId) this.dailyKey = dailyKeyFor(this.clientId, this.scheduledDate);
    if (this.fullContent) this.contentFingerprint = fingerprintPostText(this.fullContent);
    if (!this.platforms?.length) this.set("platforms", postPlatforms(this));
  }
  if (this.isNew || this.isModified("status")) {
    for (const [key, value] of Object.entries(statesFor(this.status))) {
      if (this.isNew && this.get(key)) continue;
      this.set(key, value);
    }
  }
});

// Deleted posts stay stored for duplicate checks but are invisible to ordinary reads.
contentDraftSchema.pre(
  ["find", "findOne", "countDocuments", "distinct", "findOneAndUpdate", "updateOne", "updateMany"],
  { document: false, query: true },
  function (this: mongoose.Query<unknown, unknown>) {
    const filter = this.getFilter() as Record<string, unknown>;
    if (!("deletedAt" in filter)) this.where({ deletedAt: null });
  },
);
contentDraftSchema.pre("aggregate", function () {
  this.pipeline().unshift({ $match: { deletedAt: null } });
});

contentDraftSchema.pre(["updateOne", "updateMany", "findOneAndUpdate"], { document: false, query: true }, function (this: mongoose.Query<unknown, unknown>) {
  const update = this.getUpdate() as Record<string, unknown> | null;
  if (!update || Array.isArray(update)) return;
  const set = ((update.$set as Record<string, unknown> | undefined) ?? update) as Record<string, unknown>;
  if (typeof set.status !== "string") return;
  for (const [key, value] of Object.entries(statesFor(set.status))) {
    if (!(key in set)) set[key] = value;
  }
});

if (models.ContentDraft && !models.ContentDraft.schema.path("dailyKey")) mongoose.deleteModel("ContentDraft");

export type ContentDraftDocument = InferSchemaType<typeof contentDraftSchema> & {
  _id: Schema.Types.ObjectId;
};

export const ContentDraft = models.ContentDraft || model("ContentDraft", contentDraftSchema);
