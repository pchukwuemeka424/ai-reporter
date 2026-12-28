import mongoose from "mongoose";
import { redisCommand } from "@/lib/redis/client";
import { logger } from "@/lib/logging/logger";
import { LiveEventModel } from "@/models/LiveEvent";
import { LIVE_CHANNEL, type LiveEvent, type LiveMessage } from "@/lib/live/types";
import { traceStorage } from "@/lib/live/context";

const SENSITIVE = /password|secret|token|api[_-]?key|authorization|encrypted/i;

export function redact(value: string, limit = 700): string {
  let text = value;
  for (const [key, secret] of Object.entries(process.env)) {
    if (secret && secret.length >= 8 && /SECRET|TOKEN|KEY|PASSWORD|MONGODB_URI|REDIS_URL/.test(key)) {
      if (key === "MONGODB_URI" || key === "REDIS_URL") {
        if (/\/\/[^/@]+:[^/@]+@/.test(secret)) text = text.split(secret).join("[redacted]");
      } else {
        text = text.split(secret).join("[redacted]");
      }
    }
  }
  text = text
    .replace(/\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/g, "[redacted]")
    .replace(/\b(?:sk-|ci_live_|rl_live_)[A-Za-z0-9_-]{12,}\b/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function flatten(value: unknown, depth = 0): string[] {
  if (value == null || depth > 3) return [];
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  if (typeof value === "number" || typeof value === "boolean") return [String(value)];
  if (Array.isArray(value)) return value.slice(0, 4).flatMap((item) => flatten(item, depth + 1));
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, item]) => {
      if (SENSITIVE.test(key)) return [];
      const parts = flatten(item, depth + 1);
      if (!parts.length) return [];
      return [`${key}: ${parts.join("; ")}`];
    });
  }
  return [];
}

export function summarize(value: unknown): string {
  return redact(flatten(value).join(" · "));
}

const g = globalThis as typeof globalThis & {
  deskChangeTimer?: NodeJS.Timeout;
  deskPendingChanges?: Map<string, { model: string; clientId?: string }>;
};

async function publish(message: LiveMessage): Promise<void> {
  if (process.env.NODE_ENV === "test" && process.env.LIVE_TEST_REDIS !== "true") return;
  try {
    await redisCommand((redis) => redis.publish(LIVE_CHANNEL, JSON.stringify(message)), 1000);
  } catch (error) {
    logger.debug({ err: error }, "Live event could not be published");
  }
}

export function serializeEvent(doc: Record<string, unknown>): LiveEvent {
  const event: Record<string, unknown> = { ...doc, id: String(doc._id) };
  delete event._id;
  delete event.__v;
  event.createdAt = new Date(doc.createdAt as string | Date).toISOString();
  return event as unknown as LiveEvent;
}

export type NewLiveEvent = Omit<LiveEvent, "id" | "createdAt">;

export async function recordLiveEvent(input: NewLiveEvent): Promise<void> {
  try {
    if (mongoose.connection.readyState !== 1) return;
    const trace = traceStorage.getStore();
    const clean = {
      ...input,
      clientId: input.clientId ? String(input.clientId) : undefined,
      workflowRunId: input.workflowRunId ? String(input.workflowRunId) : undefined,
      workflowType: input.workflowType ?? trace?.workflowType,
      topic: input.topic ?? trace?.topic,
      platform: input.platform ?? trace?.platform,
      summary: redact(input.summary ?? ""),
      error: input.error ? redact(input.error) : undefined,
    };
    const doc = await LiveEventModel.create(clean);
    await publish({ type: "agent", event: serializeEvent(doc.toObject() as Record<string, unknown>) });
  } catch (error) {
    logger.warn({ err: error }, "Live event could not be recorded");
  }
}

function objectIdString(value: unknown): string | undefined {
  if (!value) return undefined;
  if (typeof value === "string") return mongoose.isValidObjectId(value) ? value : undefined;
  if (value instanceof mongoose.Types.ObjectId) return String(value);
  return undefined;
}

export function notifyChange(modelName: string, clientId?: string): void {
  if (process.env.NODE_ENV === "test" && process.env.LIVE_TEST_REDIS !== "true") return;
  const pending = (g.deskPendingChanges ??= new Map());
  pending.set(`${modelName}:${clientId ?? ""}`, { model: modelName, clientId });
  if (g.deskChangeTimer) return;
  g.deskChangeTimer = setTimeout(() => {
    g.deskChangeTimer = undefined;
    const changes = [...pending.values()];
    pending.clear();
    for (const change of changes) void publish({ type: "change", ...change });
  }, 250);
  g.deskChangeTimer.unref?.();
}

const IGNORED = new Set(["LiveEvent", "TelegramNonce"]);

export function installChangeTracking(): void {
  const attach = (schema: mongoose.Schema) => {
    if ((schema as unknown as { $liveTracking?: boolean }).$liveTracking) return;
    (schema as unknown as { $liveTracking?: boolean }).$liveTracking = true;

    schema.post("save", function (doc: mongoose.Document & { clientId?: unknown }) {
      const name = (doc.constructor as typeof mongoose.Model).modelName;
      if (IGNORED.has(name)) return;
      notifyChange(name, name === "Client" ? String(doc._id) : objectIdString(doc.clientId));
    });

    schema.post("deleteOne", { document: true, query: false }, function (this: mongoose.Document) {
      const doc = this as mongoose.Document & { clientId?: unknown };
      const name = (doc.constructor as typeof mongoose.Model).modelName;
      if (!IGNORED.has(name)) notifyChange(name, objectIdString(doc.clientId));
    });

    schema.post(
      ["updateOne", "updateMany", "findOneAndUpdate", "findOneAndDelete", "findOneAndReplace", "replaceOne", "deleteOne", "deleteMany"],
      { document: false, query: true },
      function (this: mongoose.Query<unknown, unknown>) {
        const name = this.model?.modelName;
        if (!name || IGNORED.has(name)) return;
        const filter = this.getFilter() as Record<string, unknown>;
        notifyChange(name, name === "Client" ? objectIdString(filter._id) : objectIdString(filter.clientId));
      },
    );

    schema.post("insertMany", function (docs: unknown) {
      const list = Array.isArray(docs) ? docs : [docs];
      const first = list[0] as (mongoose.Document & { clientId?: unknown }) | undefined;
      const name = (first?.constructor as typeof mongoose.Model | undefined)?.modelName;
      if (name && !IGNORED.has(name)) notifyChange(name);
    });

    schema.post("bulkWrite", function (this: mongoose.Model<unknown>) {
      const name = this?.modelName;
      if (name && !IGNORED.has(name)) notifyChange(name);
    });
  };

  const state = globalThis as typeof globalThis & { deskTrackingInstalled?: boolean };
  if (!state.deskTrackingInstalled) {
    state.deskTrackingInstalled = true;
    mongoose.plugin(attach);
  }
  for (const existing of Object.values(mongoose.models)) attach(existing.schema);
}
