import type { Role } from '@prisma/client';

/** What requireAuth attaches to req.user — never the full DB row. */
export interface AuthenticatedUser {
  id: string;
  role: Role;
}

export interface AccessTokenPayload {
  sub: string;
  role: Role;
  iss: string;
  aud: string;
  iat: number;
  exp: number;
  jti: string;
}

/** jti equals the corresponding RefreshToken.id — see repositories/refreshToken.repository.ts. */
export interface RefreshTokenPayload {
  sub: string;
  iss: string;
  aud: string;
  iat: number;
  exp: number;
  jti: string;
}

/** The request-derived context threaded through every auth operation for
 *  SecurityEvent/AuditLog/RefreshToken metadata. */
export interface RequestContext {
  ipAddress: string;
  userAgent: string | null;
}
