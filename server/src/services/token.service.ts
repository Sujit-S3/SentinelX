import { createHash, randomUUID } from 'node:crypto';
import type { Role } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import type { AccessTokenPayload, RefreshTokenPayload } from '../types/auth';
import { AuthenticationError } from '../utils/errors';

/**
 * Same issuer (identifies "issued by SentinelX's API"), different audience
 * per token type. Access/refresh already can't cross-verify because they're
 * signed with different secrets — the distinct audience is a second,
 * independent layer in case of secret misconfiguration.
 */
export const JWT_ISSUER = 'sentinelx-api';
export const ACCESS_TOKEN_AUDIENCE = 'sentinelx-access';
export const REFRESH_TOKEN_AUDIENCE = 'sentinelx-refresh';

/**
 * Pinned explicitly on both sign and verify. jsonwebtoken only trusts the
 * algorithms you pass to `verify` — never derives it from the token's own
 * header — so this is what prevents `alg: none` and RS256/HS256 confusion
 * attacks, not just documentation.
 */
const ALGORITHM = 'HS256';

export interface SignedToken {
  token: string;
  jti: string;
  expiresAt: Date;
}

export function signAccessToken(userId: string, role: Role): SignedToken {
  const jti = randomUUID();
  const token = jwt.sign({ sub: userId, role }, config.jwt.accessSecret, {
    algorithm: ALGORITHM,
    issuer: JWT_ISSUER,
    audience: ACCESS_TOKEN_AUDIENCE,
    expiresIn: config.jwt.accessTokenTtlSeconds,
    jwtid: jti,
  });
  return { token, jti, expiresAt: new Date(Date.now() + config.jwt.accessTokenTtlSeconds * 1000) };
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = safeVerify(token, config.jwt.accessSecret, ACCESS_TOKEN_AUDIENCE);
  if (typeof decoded.role !== 'string' || typeof decoded.jti !== 'string') {
    throw new AuthenticationError('Invalid or expired token');
  }
  return decoded as AccessTokenPayload;
}

/**
 * `jti` must be the caller-generated RefreshToken.id (see auth.service.ts)
 * so the DB row and the signed JWT correlate 1:1 for rotation/reuse checks.
 */
export function signRefreshToken(userId: string, jti: string): SignedToken {
  const token = jwt.sign({ sub: userId }, config.jwt.refreshSecret, {
    algorithm: ALGORITHM,
    issuer: JWT_ISSUER,
    audience: REFRESH_TOKEN_AUDIENCE,
    expiresIn: config.jwt.refreshTokenTtlSeconds,
    jwtid: jti,
  });
  return { token, jti, expiresAt: new Date(Date.now() + config.jwt.refreshTokenTtlSeconds * 1000) };
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  const decoded = safeVerify(token, config.jwt.refreshSecret, REFRESH_TOKEN_AUDIENCE);
  return decoded as RefreshTokenPayload;
}

/**
 * SHA-256, not Argon2: unlike a human password, a refresh token is already
 * a high-entropy random value (the signature alone makes it unguessable),
 * so a fast cryptographic hash is sufficient — Argon2's deliberate
 * slowness defends against brute-forcing a small guessable space, which
 * doesn't apply here and would just add latency for no security benefit.
 */
export function hashRefreshToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

function safeVerify(
  token: string,
  secret: string,
  audience: string,
): jwt.JwtPayload & { sub: string; jti: string } {
  let decoded: string | jwt.JwtPayload;
  try {
    decoded = jwt.verify(token, secret, {
      algorithms: [ALGORITHM],
      issuer: JWT_ISSUER,
      audience,
    });
  } catch {
    // Signature, expiry, issuer, audience, and algorithm failures all
    // collapse to the same generic error — never tell the caller which
    // specific check failed.
    throw new AuthenticationError('Invalid or expired token');
  }

  if (
    typeof decoded === 'string' ||
    typeof decoded.sub !== 'string' ||
    typeof decoded.jti !== 'string'
  ) {
    throw new AuthenticationError('Invalid or expired token');
  }

  return decoded as jwt.JwtPayload & { sub: string; jti: string };
}
