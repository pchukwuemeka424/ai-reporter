import "dotenv/config";
import { loadEnv } from "../src/config/env";
import { connectDatabase, disconnectDatabase } from "../src/lib/database/connection";
import { ensureDefaults } from "../src/services/settings/settings.service";
import { ingestConfiguredSources } from "../src/lib/research/sources";

async function main() {
  loadEnv();
  await connectDatabase();
  await ensureDefaults();
  const items = await ingestConfiguredSources();
  console.log(`Ingested ${items.length} retrieved intelligence items`);
  await disconnectDatabase();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
