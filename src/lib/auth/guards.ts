import { auth } from "@/lib/auth/auth";
import { UserError } from "@/lib/errors";
import type { SessionUser, UserRole } from "@/types";

export class AuthError extends UserError {
  constructor(message: string, status = 401) {
    super(message, status);
    this.name = "AuthError";
  }
}

export async function requireSession(): Promise<SessionUser> {
  const session = await auth();
  if (!session?.user?.id) {
    throw new AuthError("Authentication required", 401);
  }
  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
    role: session.user.role,
  };
}

export async function requireRole(roles: UserRole[]): Promise<SessionUser> {
  const user = await requireSession();
  if (!roles.includes(user.role)) {
    throw new AuthError("Insufficient permissions", 403);
  }
  return user;
}

export async function requireAdmin(): Promise<SessionUser> {
  return requireRole(["admin"]);
}
