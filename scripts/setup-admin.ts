import "dotenv/config";
import { loadEnv, getEnv } from "../src/config/env";
import { connectDatabase, disconnectDatabase } from "../src/lib/database/connection";
import { hashPassword } from "../src/lib/auth/password";
import { User } from "../src/models/User";
import { ensureDefaults } from "../src/services/settings/settings.service";

async function main() {
  loadEnv();
  const env = getEnv();
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) {
    throw new Error("ADMIN_EMAIL and ADMIN_PASSWORD are required");
  }
  await connectDatabase();
  await ensureDefaults();
  const passwordHash = await hashPassword(env.ADMIN_PASSWORD);
  const user = await User.findOneAndUpdate(
    { email: env.ADMIN_EMAIL.toLowerCase() },
    {
      $set: {
        email: env.ADMIN_EMAIL.toLowerCase(),
        name: env.ADMIN_NAME,
        passwordHash,
        role: "admin",
        isActive: true,
        telegramUserId: env.telegramAuthorizedUserIds[0],
      },
    },
    { upsert: true, new: true },
  );
  console.log(`Administrator ready: ${user.email}`);
  await disconnectDatabase();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
