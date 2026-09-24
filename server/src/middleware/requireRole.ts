import type { Role } from '@prisma/client';
import type { NextFunction, Request, Response } from 'express';
import { AuthenticationError, AuthorizationError } from '../utils/errors';

/**
 * Explicit allowlist, not an implicit hierarchy — a route that should also
 * admit ADMIN alongside ANALYST lists both (e.g. requireRole('ADMIN',
 * 'ANALYST')) rather than the middleware inferring rank. Keeps every
 * route's authorization auditable by reading its own middleware chain.
 *
 * Must run after requireAuth — depends on req.user already being set.
 */
export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AuthenticationError('Authentication required'));
      return;
    }
    if (!roles.includes(req.user.role)) {
      next(new AuthorizationError('Insufficient permissions'));
      return;
    }
    next();
  };
}
