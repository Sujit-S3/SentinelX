import type { NextFunction, Request, Response } from 'express';
import { verifyAccessToken } from '../services/token.service';
import { AuthenticationError } from '../utils/errors';

const BEARER_PREFIX = 'Bearer ';

/**
 * Stateless: verifies the access-token JWT only, no database lookup. This
 * is deliberate (see docs/architecture.md) — the tradeoff is that an
 * isActive/lockout change takes up to one access-token TTL (<=15 min) to
 * take effect here, while refresh always re-checks the database.
 */
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith(BEARER_PREFIX)) {
    next(new AuthenticationError('Authentication required'));
    return;
  }

  const token = header.slice(BEARER_PREFIX.length).trim();
  if (!token) {
    next(new AuthenticationError('Authentication required'));
    return;
  }

  try {
    const payload = verifyAccessToken(token);
    req.user = { id: payload.sub, role: payload.role };
    next();
  } catch (err) {
    next(err);
  }
}
