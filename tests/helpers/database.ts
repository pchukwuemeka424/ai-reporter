import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { resetEnvCache } from "@/config/env";
import { connectDatabase, disconnectDatabase } from "@/lib/database/connection";

let memory: MongoMemoryServer | null = null;

/** A throwaway database per test file. Never uses the database from .env. */
export async function startTestDatabase(): Promise<void> {
  const name = `cybershield_test_${crypto.randomUUID().slice(0, 8)}`;
  try {
    memory = await MongoMemoryServer.create();
    process.env.MONGODB_URI = memory.getUri();
  } catch {
    process.env.MONGODB_URI = "mongodb://127.0.0.1:27017";
  }
  process.env.MONGODB_DB = name;
  resetEnvCache();
  await connectDatabase();
  // Unique indexes are part of what the tests rely on.
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
}

export async function stopTestDatabase(): Promise<void> {
  await mongoose.connection.db?.dropDatabase();
  await disconnectDatabase();
  await memory?.stop();
  memory = null;
}
