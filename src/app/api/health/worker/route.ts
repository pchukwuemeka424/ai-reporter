import { NextResponse } from "next/server";
import { pingRedis } from "@/lib/redis/client";
import { getDailyQueue } from "@/lib/queue/queues";

export async function GET() {
  try {
    const redis = await pingRedis();
    const counts = await getDailyQueue().getJobCounts();
    return NextResponse.json({ ok: redis, redis, queues: counts, timestamp: new Date().toISOString() });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Worker health failed" },
      { status: 503 },
    );
  }
}
