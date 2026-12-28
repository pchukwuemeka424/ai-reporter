import { NextResponse } from "next/server";
import { pingDatabase } from "@/lib/database/connection";
import { pingRedis } from "@/lib/redis/client";
import { hasLiveLlmCredentials, hasLiveTelegramConfig } from "@/services/settings/settings.service";

export async function GET() {
  const checks = {
    database: false,
    redis: false,
    llmConfigured: false,
    telegramConfigured: false,
  };

  try {
    checks.database = await pingDatabase();
  } catch {
    checks.database = false;
  }

  try {
    checks.redis = await pingRedis();
  } catch {
    checks.redis = false;
  }

  try {
    checks.llmConfigured = await hasLiveLlmCredentials();
    checks.telegramConfigured = await hasLiveTelegramConfig();
  } catch {
    // env may be invalid during isolated health probes
  }

  const healthy = checks.database && checks.redis;
  return NextResponse.json(
    {
      ok: healthy,
      service: "ai-risk-desk",
      checks,
      timestamp: new Date().toISOString(),
    },
    { status: healthy ? 200 : 503 },
  );
}
