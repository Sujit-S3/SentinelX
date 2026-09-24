import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { requireRole } from '../../src/middleware/requireRole';
import { AuthenticationError, AuthorizationError } from '../../src/utils/errors';

function fakeReq(user?: { id: string; role: 'ADMIN' | 'ANALYST' | 'VIEWER' }): Request {
  return { user } as unknown as Request;
}

describe('requireRole', () => {
  it('rejects when req.user is not set (must run after requireAuth)', () => {
    const next = vi.fn();
    requireRole('ADMIN')(fakeReq(undefined), {} as Response, next);
    expect(next).toHaveBeenCalledWith(expect.any(AuthenticationError));
  });

  it('allows a role explicitly in the allowlist', () => {
    const next = vi.fn();
    requireRole('ADMIN', 'ANALYST')(
      fakeReq({ id: 'u1', role: 'ANALYST' }),
      {} as Response,
      next,
    );
    expect(next).toHaveBeenCalledWith();
  });

  it('rejects VIEWER on an ADMIN-only route', () => {
    const next = vi.fn();
    requireRole('ADMIN')(fakeReq({ id: 'u1', role: 'VIEWER' }), {} as Response, next);
    expect(next).toHaveBeenCalledWith(expect.any(AuthorizationError));
  });

  it('rejects ANALYST on an ADMIN-only route', () => {
    const next = vi.fn();
    requireRole('ADMIN')(fakeReq({ id: 'u1', role: 'ANALYST' }), {} as Response, next);
    expect(next).toHaveBeenCalledWith(expect.any(AuthorizationError));
  });

  it('allows ADMIN through', () => {
    const next = vi.fn();
    requireRole('ADMIN')(fakeReq({ id: 'u1', role: 'ADMIN' }), {} as Response, next);
    expect(next).toHaveBeenCalledWith();
  });

  it('does not implicitly grant ADMIN analyst-only access unless explicitly listed', () => {
    // requireRole is an explicit allowlist, not a rank hierarchy — routes
    // that want "ADMIN and ANALYST both allowed" must list both.
    const next = vi.fn();
    requireRole('ANALYST')(fakeReq({ id: 'u1', role: 'ADMIN' }), {} as Response, next);
    expect(next).toHaveBeenCalledWith(expect.any(AuthorizationError));
  });
});
