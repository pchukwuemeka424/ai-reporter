import { Schema, model, models, type InferSchemaType } from "mongoose";

const topicScoreSchema = new Schema(
  {
    relevance: Number,
    freshness: Number,
    significance: Number,
    audienceInterest: Number,
    evidence: Number,
    originality: Number,
    total: Number,
  },
  { _id: false },
);

const ideaScoreSchema = new Schema(
  {
    hookStrength: Number,
    discussionPotential: Number,
    audienceRelevance: Number,
    leadPotential: Number,
    originality: Number,
    total: Number,
  },
  { _id: false },
);

const topicSchema = new Schema(
  {
    clientId: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    title: { type: String, required: true, index: true },
    slug: { type: String, required: true },
    description: { type: String, required: true },
    pillarKey: { type: String, required: true, index: true },
    kind: { type: String, enum: ["breaking", "evergreen"], default: "breaking" },
    priority: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ["discovered", "selected", "researched", "drafted", "published", "skipped", "archived", "suggested"],
      default: "discovered",
      index: true,
    },
    originalityScore: { type: Number, default: 0 },
    scores: { type: topicScoreSchema },
    sourceIds: { type: [{ type: Schema.Types.ObjectId, ref: "ResearchSource" }], default: [] },
    sourceUrls: { type: [String], default: [] },
    /** Kept so revisions work from the same verified material as the first draft. */
    confirmedFacts: { type: [String], default: [] },
    analysis: { type: String },
    angle: { type: String },
    discussionQuestion: { type: String },
    hook: { type: String },
    exampleScenario: { type: String },
    platformPlans: { type: Schema.Types.Mixed },
    /** Overrides the client's own region and audience for this topic. */
    country: { type: String },
    audience: { type: String },
    /** "manual" topics were entered by a person and get a wider evidence search. */
    origin: { type: String, enum: ["desk", "manual"], default: "desk" },
    /** What the person typed, and the batch of ideas it produced. */
    seedTopic: { type: String },
    ideaBatchId: { type: String, index: true },
    ideaScores: { type: ideaScoreSchema },
    ideaReason: { type: String },
    skipReason: { type: String },
    cveIds: { type: [String], default: [] },
    keywords: { type: [String], default: [] },
    researchDate: { type: Date, default: Date.now, index: true },
    lastPublishedAt: { type: Date },
    workflowRunId: { type: Schema.Types.ObjectId, ref: "WorkflowRun", index: true },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true, collection: "topics" },
);

topicSchema.index({ clientId: 1, slug: 1 }, { unique: true });
topicSchema.index({ title: "text", description: "text", keywords: "text" });
topicSchema.index({ lastPublishedAt: 1, pillarKey: 1 });

export type TopicDocument = InferSchemaType<typeof topicSchema> & { _id: Schema.Types.ObjectId };

export const Topic = models.Topic || model("Topic", topicSchema);
