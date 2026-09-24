import type { CookieOptions, Response } from 'express';
import { config } from '../config';

export const REFRESH_COOKIE_NAME = 'refreshToken';
/**
 * Scoped to the whole /api/auth prefix, not just /api/auth/refresh.
 *
 * Phase 11 live-integration finding: it was previously scoped to exactly
 * '/api/auth/refresh', which matches the refresh route itself but is a
 * *different path* from /api/auth/logout — a real browser (or any HTTP
 * client that honors cookie Path scoping) never attaches a cookie to a
 * request whose path isn't under the cookie's own path, so logout's
 * `readRefreshCookie` always saw `undefined` and silently no-op'd,
 * meaning the refresh token was never actually revoked on logout even
 * though the response looked like a normal 200. The existing test suite
 * never caught this because it set the Cookie header manually
 * (bypassing real path-matching) rather than through a real cookie jar —
 * see tests/integration/auth.routes.test.ts's logout-via-agent test.
 */
export const REFRESH_COOKIE_PATH = '/api/auth';

/**
 * `secure: isProduction` rather than always-true: a real browser silently
 * drops Secure cookies over plain HTTP, which is exactly how local dev
 * (http://localhost) runs. In production (HTTPS-only) this is always true.
 * Pure function so both branches are unit-testable without touching env.
 */
export function buildRefreshCookieOptions(isProduction: boolean, maxAgeMs: number): CookieOptions {
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
    maxAge: maxAgeMs,
  };
}

export function setRefreshCookie(res: Response, token: string, expiresAt: Date): void {
  const maxAgeMs = Math.max(0, expiresAt.getTime() - Date.now());
  res.cookie(
    REFRESH_COOKIE_NAME,
    token,
    buildRefreshCookieOptions(config.env.isProduction, maxAgeMs),
  );
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: config.env.isProduction,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
  });
}
