import "dotenv/config";
import { loadEnv, getEnv } from "../src/config/env";
import { connectDatabase } from "../src/lib/database/connection";
import mongoose from "mongoose";

async function main() {
  loadEnv();
  const env = getEnv();
  await connectDatabase();
  const db = mongoose.connection.db;
  if (!db) throw new Error("Database is not connected");

  await db.command({
    createSearchIndexes: "research_documents",
    indexes: [
      {
        name: env.ATLAS_VECTOR_INDEX,
        type: "vectorSearch",
        definition: {
          fields: [
            {
              type: "vector",
              path: "embedding",
              numDimensions: 1536,
              similarity: "cosine",
            },
            { type: "filter", path: "clientId" },
            { type: "filter", path: "category" },
            { type: "filter", path: "documentType" },
          ],
        },
      },
    ],
  });
  console.log(`Requested Atlas Vector Search index ${env.ATLAS_VECTOR_INDEX}`);
  await mongoose.disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
