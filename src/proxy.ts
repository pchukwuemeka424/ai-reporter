import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SECURITY_HEADERS } from "@/lib/security/headers";

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const response = NextResponse.next();

  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    response.headers.set(key, value);
  }
  const host = request.headers.get("host");
  if (host && /^[a-zA-Z0-9.\-:[\]]+$/.test(host)) {
    response.headers.set(
      "Content-Security-Policy",
      SECURITY_HEADERS["Content-Security-Policy"].replace("connect-src 'self'", `connect-src 'self' ws://${host} wss://${host}`),
    );
  }

  const requestId = request.headers.get("x-request-id") ?? crypto.randomUUID();
  response.headers.set("x-request-id", requestId);

  if (pathname === "/" || pathname === "/login" || pathname.startsWith("/login/")) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  if (pathname === "/dashboard/clients" || pathname.startsWith("/dashboard/clients/")) {
    return NextResponse.redirect(new URL("/dashboard/settings", request.url));
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
