import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/guards";
import { finishOAuth } from "@/services/publishing/oauth.service";
import { getEnv } from "@/config/env";

export async function GET(request: Request, context: { params: Promise<{ platform: string }> }) {
  const { platform } = await context.params;
  const url = new URL(request.url);
  const app = getEnv().APP_URL;
  try {
    await requireAdmin();
    if (platform !== "linkedin" && platform !== "facebook") throw new Error("Unknown platform");
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    if (!code || !state) throw new Error(url.searchParams.get("error_description") || "Connection was cancelled");
    const result = await finishOAuth(platform, code, state);
    return NextResponse.redirect(`${app}/dashboard/clients/${result.clientId}?pending=${result.pendingId}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Connection failed";
    return NextResponse.redirect(`${app}/dashboard/clients?error=${encodeURIComponent(message)}`);
  }
}
