import { connectDatabase } from "@/lib/database/connection";
import { AuditLog } from "@/models/AuditLog";

export async function writeAuditLog(input: {
  actorId?: string;
  actorType?: "user" | "telegram" | "system" | "cron";
  action: string;
  resourceType: string;
  resourceId?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
  correlationId?: string;
}): Promise<void> {
  await connectDatabase();
  await AuditLog.create({
    actorId: input.actorId,
    actorType: input.actorType ?? "system",
    action: input.action,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    details: input.details ?? {},
    ipAddress: input.ipAddress,
    correlationId: input.correlationId,
  });
}
