import { z } from "zod";
import { jsonOk, handleRouteError, getClientIp, jsonError } from "@/lib/api/http";
import { assertCsrf } from "@/lib/security/csrf";
import { rateLimit } from "@/lib/security/rate-limit";
import { readSignOff, submitSignOff } from "@/services/signoff/signoff.service";

async function limited(request: Request) {
  const result = await rateLimit({
    key: `${getClientIp(request)}:signoff`,
    limit: 30,
    windowSeconds: 60,
  });
  return result.allowed;
}

export async function GET(request: Request) {
  try {
    if (!(await limited(request))) return jsonError("Rate limit exceeded", 429);
    const token = new URL(request.url).searchParams.get("token") ?? "";
    return jsonOk(await readSignOff(token));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: Request) {
  try {
    if (!(await limited(request))) return jsonError("Rate limit exceeded", 429);
    await assertCsrf(request);
    const body = z
      .object({
        token: z.string(),
        decision: z.enum(["approve", "comment"]),
        comment: z.string().max(2000).optional(),
      })
      .parse(await request.json());
    return jsonOk(await submitSignOff(body));
  } catch (error) {
    return handleRouteError(error);
  }
}
