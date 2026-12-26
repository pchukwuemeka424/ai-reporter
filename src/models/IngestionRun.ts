import { Schema, model, models, type InferSchemaType } from "mongoose";

/** One shared research pull per UTC day, used by every client. */
const ingestionRunSchema = new Schema(
  {
    date: { type: String, required: true, unique: true },
    status: { type: String, enum: ["running", "completed", "failed"], required: true },
    itemCount: { type: Number, default: 0 },
    error: { type: String },
    startedAt: { type: Date },
    completedAt: { type: Date },
  },
  { timestamps: true, collection: "ingestion_runs" },
);

export type IngestionRunDocument = InferSchemaType<typeof ingestionRunSchema> & {
  _id: Schema.Types.ObjectId;
};

export const IngestionRun = models.IngestionRun || model("IngestionRun", ingestionRunSchema);
