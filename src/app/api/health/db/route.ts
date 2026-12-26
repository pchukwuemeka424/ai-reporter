import { NextResponse } from "next/server";
import { pingDatabase } from "@/lib/database/connection";

export async function GET() {
  try {
    const ok = await pingDatabase();
    return NextResponse.json({ ok }, { status: ok ? 200 : 503 });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Database unavailable" },
      { status: 503 },
    );
  }
}
