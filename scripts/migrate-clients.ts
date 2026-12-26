import "dotenv/config";
import { loadEnv } from "../src/config/env";
import { connectDatabase, disconnectDatabase } from "../src/lib/database/connection";
import { ensureDefaults } from "../src/services/settings/settings.service";
import { migrateToClients } from "../src/services/clients/migrate";

async function main() {
  loadEnv();
  await connectDatabase();
  await ensureDefaults();
  const result = await migrateToClients();
  console.log(
    result.created
      ? `Created the first client and updated ${result.updated} records`
      : `Clients already exist. Updated ${result.updated} records`,
  );
  await disconnectDatabase();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
