import { NextResponse } from "next/server";
import { finishOAuth } from "@/services/publishing/oauth.service";
import { getEnv } from "@/config/env";

export async function GET(request: Request, context: { params: Promise<{ platform: string }> }) {
  const { platform } = await context.params;
  const url = new URL(request.url);
  const app = getEnv().APP_URL;
  try {
    if (platform !== "linkedin" && platform !== "facebook") throw new Error("Unknown platform");
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    if (!code || !state) throw new Error(url.searchParams.get("error_description") || "Connection was cancelled");
    const result = await finishOAuth(platform, code, state);
    return NextResponse.redirect(`${app}/dashboard/settings?pending=${result.pendingId}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Connection failed";
    return NextResponse.redirect(`${app}/dashboard/settings?error=${encodeURIComponent(message)}`);
  }
}
