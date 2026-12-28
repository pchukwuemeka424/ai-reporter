import { assertCsrf } from "@/lib/security/csrf";
import { rateLimit } from "@/lib/security/rate-limit";
import { getClientIp, handleRouteError, jsonError } from "@/lib/api/http";
import { connectDatabase } from "@/lib/database/connection";
import { loadClient } from "@/lib/clients/scope";
import type { ClientDocument } from "@/models/Client";

export async function withRequest(
  request: Request,
  handler: () => Promise<Response>,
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
    if (options.mutate) {
      await assertCsrf(request);
    }
    return await handler();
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
  handler: (client: ClientDocument) => Promise<Response>,
  options: { mutate?: boolean; limit?: number } = {},
): Promise<Response> {
  return withRequest(
    request,
    async () => {
      await connectDatabase();
      let clientId: string;
      try {
        clientId = clientIdFrom(request);
      } catch {
        return jsonError("Choose a client", 400);
      }
      const client = await loadClient(clientId);
      return handler(client);
    },
    options,
  );
}
