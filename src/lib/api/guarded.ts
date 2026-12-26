import { requireSession } from "@/lib/auth/guards";
import { assertCsrf } from "@/lib/security/csrf";
import { rateLimit } from "@/lib/security/rate-limit";
import { getClientIp, handleRouteError, jsonError } from "@/lib/api/http";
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
