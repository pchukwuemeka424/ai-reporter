import { NextResponse } from "next/server";
import { pingRedis } from "@/lib/redis/client";

export async function GET() {
  try {
    const ok = await pingRedis();
    return NextResponse.json({ ok }, { status: ok ? 200 : 503 });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Redis unavailable" },
      { status: 503 },
    );
  }
}
