export const dynamic = "force-dynamic";

/** Process liveness, independent of external databases. */
export async function GET() {
  return Response.json({ ok: true, service: "web", timestamp: new Date().toISOString() });
}
