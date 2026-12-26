import { Schema, model, models, type InferSchemaType } from "mongoose";

const auditLogSchema = new Schema(
  {
    actorId: { type: Schema.Types.ObjectId, ref: "User" },
    actorType: { type: String, enum: ["user", "telegram", "system", "cron"], default: "system" },
    action: { type: String, required: true, index: true },
    resourceType: { type: String, required: true },
    resourceId: { type: String },
    details: { type: Schema.Types.Mixed, default: {} },
    ipAddress: { type: String },
    correlationId: { type: String, index: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "audit_logs" },
);

auditLogSchema.index({ createdAt: -1 });

export type AuditLogDocument = InferSchemaType<typeof auditLogSchema> & {
  _id: Schema.Types.ObjectId;
};

export const AuditLog = models.AuditLog || model("AuditLog", auditLogSchema);
