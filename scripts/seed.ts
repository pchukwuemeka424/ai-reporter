import "dotenv/config";
import { loadEnv } from "../src/config/env";
import { connectDatabase, disconnectDatabase } from "../src/lib/database/connection";
import { ensureDefaults } from "../src/services/settings/settings.service";

async function main() {
  loadEnv();
  await connectDatabase();
  await ensureDefaults();
  console.log("Default pillars, sources, and settings seeded");
  await disconnectDatabase();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
