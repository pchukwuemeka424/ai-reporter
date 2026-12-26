import { getRedis } from "@/lib/redis/client";

export const WORKER_HEARTBEAT_KEY = "worker:heartbeat";
const TTL_SECONDS = 45;

export async function beatWorkerHeartbeat(): Promise<void> {
  await getRedis().set(WORKER_HEARTBEAT_KEY, new Date().toISOString(), "EX", TTL_SECONDS);
}

export async function readWorkerHeartbeat(): Promise<string | null> {
  return getRedis().get(WORKER_HEARTBEAT_KEY);
}
