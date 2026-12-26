import { requireAdmin, requireSession } from "@/lib/auth/guards";
import { assertCsrf } from "@/lib/security/csrf";
import { rateLimit } from "@/lib/security/rate-limit";
import { getClientIp, handleRouteError, jsonError } from "@/lib/api/http";
import { connectDatabase } from "@/lib/database/connection";
import { loadClient } from "@/lib/clients/scope";
import type { ClientDocument } from "@/models/Client";
import type { SessionUser } from "@/types";

export async function withAuth(
  request: Request,
  handler: (user: SessionUser) => Promise<Response>,
  options: { mutate?: boolean; limit?: number } = {},
): Promise<Response> {
  try {
    const ip = getClientIp(request);
    const limited = await rateLimit({
      key: `${ip}:${new URL(request.url).pathname}`,
      limit: options.limit ?? 60,
      windowSeconds: 60,
    });
    if (!limited.allowed) {
      return jsonError("Rate limit exceeded", 429);
    }
    const user = await requireSession();
    if (options.mutate) {
      await assertCsrf(request);
    }
    return await handler(user);
  } catch (error) {
    return handleRouteError(error);
  }
}

function clientIdFrom(request: Request): string {
  const id = new URL(request.url).searchParams.get("clientId");
  if (!id) throw new Error("client");
  return id;
}

/** Every client-scoped route reads clientId from the query string. */
export async function withClient(
  request: Request,
  handler: (user: SessionUser, client: ClientDocument) => Promise<Response>,
  options: { mutate?: boolean; limit?: number; admin?: boolean } = {},
): Promise<Response> {
  return withAuth(
    request,
    async (user) => {
      if (options.admin) await requireAdmin();
      await connectDatabase();
      let clientId: string;
      try {
        clientId = clientIdFrom(request);
      } catch {
        return jsonError("Choose a client", 400);
      }
      const client = await loadClient(clientId);
      return handler(user, client);
    },
    options,
  );
}
