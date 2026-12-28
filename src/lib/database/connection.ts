import mongoose from "mongoose";
import { getEnv } from "@/config/env";
import { logger } from "@/lib/logging/logger";

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
}

const globalCache = globalThis as typeof globalThis & {
  mongooseCache?: MongooseCache;
};

const cache: MongooseCache = globalCache.mongooseCache ?? {
  conn: null,
  promise: null,
};

globalCache.mongooseCache = cache;

export async function connectDatabase(): Promise<typeof mongoose> {
  const { installChangeTracking } = await import("@/lib/live/events");
  installChangeTracking();
  if (cache.conn) {
    return cache.conn;
  }

  if (!cache.promise) {
    const env = getEnv();
    cache.promise = mongoose
      .connect(env.MONGODB_URI, {
        dbName: env.MONGODB_DB,
        maxPoolSize: 20,
        minPoolSize: 2,
        serverSelectionTimeoutMS: 10_000,
      })
      .then((instance) => {
        logger.info({ db: env.MONGODB_DB }, "MongoDB connected");
        return instance;
      })
      .catch((error: unknown) => {
        cache.promise = null;
        logger.error({ err: error }, "MongoDB connection failed");
        throw error;
      });
  }

  cache.conn = await cache.promise;
  return cache.conn;
}

export async function disconnectDatabase(): Promise<void> {
  if (cache.conn) {
    await mongoose.disconnect();
    cache.conn = null;
    cache.promise = null;
  }
}

export async function pingDatabase(): Promise<boolean> {
  await connectDatabase();
  const result = await mongoose.connection.db?.admin().ping();
  return Boolean(result);
}
