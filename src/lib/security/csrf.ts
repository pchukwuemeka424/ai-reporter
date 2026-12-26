import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { getEnv } from "@/config/env";

const CSRF_COOKIE = "cs_csrf";
const CSRF_HEADER = "x-csrf-token";

export function createCsrfToken(): string {
  const nonce = randomBytes(24).toString("hex");
  const signature = createHmac("sha256", getEnv().AUTH_SECRET).update(nonce).digest("hex");
  return `${nonce}.${signature}`;
}

export function verifyCsrfToken(token: string | undefined | null): boolean {
  if (!token || !token.includes(".")) return false;
  const [nonce, signature] = token.split(".");
  if (!nonce || !signature) return false;
  const expected = createHmac("sha256", getEnv().AUTH_SECRET).update(nonce).digest("hex");
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function issueCsrfCookie(): Promise<string> {
  const token = createCsrfToken();
  const store = await cookies();
  store.set(CSRF_COOKIE, token, {
    httpOnly: false,
    sameSite: "lax",
    secure: getEnv().NODE_ENV === "production",
    path: "/",
  });
  return token;
}

export async function assertCsrf(request: Request): Promise<void> {
  const method = request.method.toUpperCase();
  if (["GET", "HEAD", "OPTIONS"].includes(method)) {
    return;
  }

  const store = await cookies();
  const cookieToken = store.get(CSRF_COOKIE)?.value;
  const headerToken = request.headers.get(CSRF_HEADER);
  if (!cookieToken || !headerToken || cookieToken !== headerToken || !verifyCsrfToken(headerToken)) {
    throw new Error("Invalid CSRF token");
  }
}

export { CSRF_COOKIE, CSRF_HEADER };
