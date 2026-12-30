import "dotenv/config";
import mongoose from "mongoose";
import { loadEnv } from "../src/config/env";
import { connectDatabase, disconnectDatabase } from "../src/lib/database/connection";
import { migrateToClients } from "../src/services/clients/migrate";
import {
  applyDailyPostsMigration,
  planDailyPostsMigration,
  type MigrationEntry,
} from "../src/services/content/daily-migration";

function print(heading: string, entries: MigrationEntry[]) {
  console.log(`\n${heading} (${entries.length})`);
  for (const entry of entries) {
    console.log(`  ${entry.date}  ${entry.status.padEnd(18)} ${entry.platform.padEnd(9)} score ${String(entry.score).padEnd(4)} ${entry.title}`);
  }
}

async function main() {
  const apply = process.argv.includes("--apply");
  loadEnv();
  if (!apply) {
    // A preview must not build the new indexes.
    mongoose.set("autoIndex", false);
    mongoose.set("autoCreate", false);
  }
  await connectDatabase();
  if (apply) await migrateToClients();
  const plan = apply ? await applyDailyPostsMigration() : await planDailyPostsMigration();

  print(apply ? "Kept" : "Will keep", plan.keep);
  print(apply ? "Permanently deleted" : "Will permanently delete", plan.remove);
  const dependents = Object.entries(plan.dependents).filter(([, count]) => count > 0);
  if (dependents.length) {
    console.log(`\nRelated records ${apply ? "deleted" : "to delete"}:`);
    for (const [name, count] of dependents) console.log(`  ${name}: ${count}`);
  }
  console.log(
    apply
      ? "\nMigration applied. Post generation is enabled."
      : "\nPreview only. Nothing was changed. Run `npm run migrate:daily-posts -- --apply` to apply it.",
  );
  await disconnectDatabase();
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
