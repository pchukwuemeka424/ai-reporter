import { NextResponse } from "next/server";
import { pingRedis } from "@/lib/redis/client";
import { getDailyQueue } from "@/lib/queue/queues";
import { readWorkerHeartbeat } from "@/lib/queue/heartbeat";

export async function GET() {
  try {
    const redis = await pingRedis();
    const heartbeat = redis ? await readWorkerHeartbeat() : null;
    const counts = redis ? await getDailyQueue().getJobCounts() : null;
    const ok = redis && Boolean(heartbeat);
    return NextResponse.json(
      { ok, redis, worker: Boolean(heartbeat), heartbeat, queues: counts, timestamp: new Date().toISOString() },
      { status: ok ? 200 : 503 },
    );
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Worker health failed" },
      { status: 503 },
    );
  }
}
