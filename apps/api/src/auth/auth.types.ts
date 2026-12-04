import type { UserRole } from "@vantx/database";

export const SESSION_COOKIE_NAME = "vantx_session";

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  orgId: string | null;
  orgName: string | null;
}

export interface JwtPayload {
  sub: string;
  role: UserRole;
  orgId: string | null;
}
