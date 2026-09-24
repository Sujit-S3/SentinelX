import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { requireAuth } from '../../src/middleware/requireAuth';
import { signAccessToken } from '../../src/services/token.service';
import { AuthenticationError } from '../../src/utils/errors';

function fakeReq(headers: Record<string, string> = {}): Request {
  return { headers, user: undefined } as unknown as Request;
}

describe('requireAuth', () => {
  it('attaches req.user for a valid token and calls next() with no error', () => {
    const { token } = signAccessToken('user-42', 'ANALYST');
    const req = fakeReq({ authorization: `Bearer ${token}` });
    const next = vi.fn();

    requireAuth(req, {} as Response, next);

    expect(next).toHaveBeenCalledWith(); // no error arg
    expect(req.user).toEqual({ id: 'user-42', role: 'ANALYST' });
  });

  it('rejects a missing Authorization header', () => {
    const next = vi.fn();
    requireAuth(fakeReq(), {} as Response, next);
    expect(next).toHaveBeenCalledWith(expect.any(AuthenticationError));
  });

  it('rejects a header that is not a Bearer token', () => {
    const next = vi.fn();
    requireAuth(fakeReq({ authorization: 'Basic dXNlcjpwYXNz' }), {} as Response, next);
    expect(next).toHaveBeenCalledWith(expect.any(AuthenticationError));
  });

  it('rejects an empty Bearer token', () => {
    const next = vi.fn();
    requireAuth(fakeReq({ authorization: 'Bearer ' }), {} as Response, next);
    expect(next).toHaveBeenCalledWith(expect.any(AuthenticationError));
  });

  it('rejects a malformed/garbage token', () => {
    const next = vi.fn();
    requireAuth(fakeReq({ authorization: 'Bearer not-a-real-token' }), {} as Response, next);
    expect(next).toHaveBeenCalledWith(expect.any(AuthenticationError));
  });

  it('never trusts a client-supplied role header instead of the token', () => {
    const { token } = signAccessToken('user-1', 'VIEWER');
    const req = fakeReq({ authorization: `Bearer ${token}`, 'x-role': 'ADMIN' });
    const next = vi.fn();

    requireAuth(req, {} as Response, next);

    expect(req.user?.role).toBe('VIEWER');
  });
});
