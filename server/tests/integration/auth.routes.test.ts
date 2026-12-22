import type { RefreshToken, User } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/user.repository');
vi.mock('../../src/repositories/refreshToken.repository');
vi.mock('../../src/services/loginProtection.service');
vi.mock('../../src/services/audit.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/services/audit.service')>();
  return { ...actual, recordAuditLog: vi.fn().mockResolvedValue(undefined) };
});
vi.mock('../../src/services/securityEvent.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/services/securityEvent.service')>();
  return { ...actual, recordSecurityEvent: vi.fn().mockResolvedValue(undefined) };
});
// Rate limiting has its own dedicated test (tests/integration/rateLimiter.test.ts)
// against a real Redis-store-swapped limiter; here it would otherwise try to
// reach a real Redis (unavailable), so it's replaced with a pass-through.
vi.mock('../../src/middleware/rateLimiter', () => ({
  createRateLimiter: () => (_req: unknown, _res: unknown, next: () => void) => next(),
  emailKeyGenerator: () => 'unused',
}));

import request from 'supertest';
import { createApp } from '../../src/app';
import { refreshTokenRepository } from '../../src/repositories/refreshToken.repository';
import { userRepository } from '../../src/repositories/user.repository';
import { recordSecurityEvent } from '../../src/services/securityEvent.service';
import { hashPassword } from '../../src/services/password.service';
import {
  signAccessToken,
  signRefreshToken,
  hashRefreshToken,
} from '../../src/services/token.service';
import * as loginProtection from '../../src/services/loginProtection.service';

const VALID_PASSWORD = 'correct-horse-battery-staple';
let validPasswordHash: string;

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'user-1',
    email: 'analyst@example.com',
    passwordHash: validPasswordHash,
    name: 'Analyst One',
    role: 'VIEWER',
    isActive: true,
    failedLoginCount: 0,
    lockedUntil: null,
    lastLoginAt: null,
    lastLoginIp: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeRefreshTokenRow(overrides: Partial<RefreshToken> = {}): RefreshToken {
  return {
    id: 'rt-1',
    userId: 'user-1',
    tokenHash: 'placeholder',
    userAgent: null,
    ipAddress: null,
    expiresAt: new Date(Date.now() + 60_000),
    revokedAt: null,
    replacedByTokenId: null,
    createdAt: new Date(),
    ...overrides,
  };
}

beforeEach(async () => {
  vi.clearAllMocks();
  validPasswordHash = await hashPassword(VALID_PASSWORD);
  vi.mocked(loginProtection.recordFailedLogin).mockResolvedValue({
    emailFailures: 1,
    ipFailures: 1,
    distinctEmailsFromIp: 1,
  });
  vi.mocked(loginProtection.hasReachedLockoutThreshold).mockReturnValue(false);
  vi.mocked(loginProtection.resetFailedLoginCounter).mockResolvedValue(undefined);
  vi.mocked(refreshTokenRepository.create).mockImplementation(async (data) =>
    makeRefreshTokenRow(data),
  );
});

const app = createApp();

describe('POST /api/auth/register', () => {
  it('registers successfully and never returns passwordHash', async () => {
    vi.mocked(userRepository.findByEmail).mockResolvedValue(null);
    vi.mocked(userRepository.create).mockImplementation(async (data) =>
      makeUser(data as Partial<User>),
    );

    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'new@example.com', password: 'a-long-enough-password', name: 'New User' });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      success: true,
      data: { user: { email: 'new@example.com', role: 'VIEWER' } },
    });
    expect(res.body.data.user).not.toHaveProperty('passwordHash');
  });

  it('rejects a duplicate email with 409', async () => {
    vi.mocked(userRepository.findByEmail).mockResolvedValue(makeUser());

    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'analyst@example.com', password: 'a-long-enough-password', name: 'X' });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
  });

  it('rejects an invalid email with 400', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'not-an-email', password: 'a-long-enough-password', name: 'X' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects a weak (too short) password with 400', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'weak@example.com', password: 'short1', name: 'X' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(userRepository.create).not.toHaveBeenCalled();
  });

  it('rejects an attempted ADMIN role injection with 400 (unknown-key strict schema)', async () => {
    const res = await request(app).post('/api/auth/register').send({
      email: 'inject@example.com',
      password: 'a-long-enough-password',
      name: 'X',
      role: 'ADMIN',
    });

    expect(res.status).toBe(400);
    expect(userRepository.create).not.toHaveBeenCalled();
  });

  it('rejects an attempted passwordHash injection with 400', async () => {
    const res = await request(app).post('/api/auth/register').send({
      email: 'inject2@example.com',
      password: 'a-long-enough-password',
      name: 'X',
      passwordHash: '$argon2id$fake',
    });

    expect(res.status).toBe(400);
    expect(userRepository.create).not.toHaveBeenCalled();
  });
});

describe('POST /api/auth/login', () => {
  it('logs in successfully: 200, accessToken in body, refreshToken only in an httpOnly cookie', async () => {
    vi.mocked(userRepository.findByEmail).mockResolvedValue(makeUser());
    vi.mocked(userRepository.update).mockResolvedValue(makeUser());

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'analyst@example.com', password: VALID_PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toEqual(expect.any(String));
    expect(res.body.data.user).not.toHaveProperty('passwordHash');
    expect(JSON.stringify(res.body)).not.toMatch(/refreshToken/i);

    const setCookie = res.headers['set-cookie'] as unknown as string[];
    expect(setCookie).toBeDefined();
    const cookieLine = setCookie.find((c) => c.startsWith('refreshToken='));
    expect(cookieLine).toBeDefined();
    expect(cookieLine).toMatch(/HttpOnly/i);
    expect(cookieLine).toMatch(/SameSite=Strict/i);
    // Scoped to the whole /api/auth prefix (not just /refresh) so
    // /api/auth/logout can also read and revoke it — see refreshCookie.ts.
    expect(cookieLine).toMatch(/Path=\/api\/auth;/i);
  });

  it('rejects wrong password and unknown email with the exact same 401 body', async () => {
    vi.mocked(userRepository.findByEmail).mockResolvedValueOnce(null);
    const res1 = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: 'whatever12345' });

    vi.mocked(userRepository.findByEmail).mockResolvedValueOnce(makeUser());
    const res2 = await request(app)
      .post('/api/auth/login')
      .send({ email: 'analyst@example.com', password: 'wrong-password' });

    expect(res1.status).toBe(401);
    expect(res2.status).toBe(401);
    expect(res1.body.error.code).toBe(res2.body.error.code);
    expect(res1.body.error.message).toBe(res2.body.error.message);
  });

  it('rejects an inactive user with a generic 401', async () => {
    vi.mocked(userRepository.findByEmail).mockResolvedValue(makeUser({ isActive: false }));

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'analyst@example.com', password: VALID_PASSWORD });

    expect(res.status).toBe(401);
  });

  it('rejects a locked user with a generic 401', async () => {
    vi.mocked(userRepository.findByEmail).mockResolvedValue(
      makeUser({ lockedUntil: new Date(Date.now() + 60_000) }),
    );

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'analyst@example.com', password: VALID_PASSWORD });

    expect(res.status).toBe(401);
  });

  it('generates a LOGIN_SUCCESS security event on success and LOGIN_FAILURE on failure', async () => {
    vi.mocked(userRepository.findByEmail).mockResolvedValue(makeUser());
    vi.mocked(userRepository.update).mockResolvedValue(makeUser());
    await request(app)
      .post('/api/auth/login')
      .send({ email: 'analyst@example.com', password: VALID_PASSWORD });
    expect(recordSecurityEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'LOGIN_SUCCESS' }),
    );

    vi.mocked(recordSecurityEvent).mockClear();
    vi.mocked(userRepository.findByEmail).mockResolvedValue(makeUser());
    await request(app)
      .post('/api/auth/login')
      .send({ email: 'analyst@example.com', password: 'wrong' });
    expect(recordSecurityEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'LOGIN_FAILURE' }),
    );
  });

  it('rejects a login body with .strict()-violating extra fields', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'analyst@example.com', password: VALID_PASSWORD, role: 'ADMIN' });
    expect(res.status).toBe(400);
  });
});

describe('GET /api/auth/me', () => {
  it('accepts a valid access token', async () => {
    const { token } = signAccessToken('user-1', 'VIEWER');
    vi.mocked(userRepository.findById).mockResolvedValue(makeUser());

    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data.user.id).toBe('user-1');
  });

  it('rejects a missing token', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
  });

  it('rejects a malformed token', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', 'Bearer garbage');
    expect(res.status).toBe(401);
  });
});

describe('POST /api/auth/refresh', () => {
  async function loginAndGetCookie() {
    vi.mocked(userRepository.findByEmail).mockResolvedValue(makeUser());
    vi.mocked(userRepository.update).mockResolvedValue(makeUser());
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'analyst@example.com', password: VALID_PASSWORD });
    const setCookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('refreshToken='),
    );
    const raw = setCookie?.split(';')[0]?.split('=')[1];
    const created = vi.mocked(refreshTokenRepository.create).mock.calls.at(-1)?.[0];
    return { raw, created };
  }

  it('rejects when no cookie is present', async () => {
    const res = await request(app).post('/api/auth/refresh');
    expect(res.status).toBe(401);
  });

  it('rotates successfully: 200, new accessToken, new refreshToken cookie', async () => {
    const { raw, created } = await loginAndGetCookie();
    expect(raw).toBeDefined();
    if (!created) throw new Error('setup failed');

    vi.mocked(refreshTokenRepository.findById).mockResolvedValue(makeRefreshTokenRow(created));
    vi.mocked(userRepository.findById).mockResolvedValue(makeUser());

    const res = await request(app).post('/api/auth/refresh').set('Cookie', `refreshToken=${raw}`);

    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toEqual(expect.any(String));
    const newSetCookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('refreshToken='),
    );
    expect(newSetCookie).toBeDefined();
    expect(newSetCookie?.split(';')[0]).not.toBe(`refreshToken=${raw}`);
    expect(refreshTokenRepository.revoke).toHaveBeenCalledWith(created.id, expect.any(String));
  });

  it('rejects an expired refresh token', async () => {
    const { raw, created } = await loginAndGetCookie();
    if (!created) throw new Error('setup failed');
    vi.mocked(refreshTokenRepository.findById).mockResolvedValue(
      makeRefreshTokenRow({ ...created, expiresAt: new Date(Date.now() - 1000) }),
    );

    const res = await request(app).post('/api/auth/refresh').set('Cookie', `refreshToken=${raw}`);
    expect(res.status).toBe(401);
  });

  it('rejects a revoked (reused) refresh token and triggers reuse detection', async () => {
    const { raw, created } = await loginAndGetCookie();
    if (!created) throw new Error('setup failed');
    vi.mocked(refreshTokenRepository.findById).mockResolvedValue(
      makeRefreshTokenRow({ ...created, revokedAt: new Date() }),
    );

    const res = await request(app).post('/api/auth/refresh').set('Cookie', `refreshToken=${raw}`);
    expect(res.status).toBe(401);
    expect(recordSecurityEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'UNUSUAL_ACCESS' }),
    );
  });

  it('rejects a garbage cookie value (invalid signature/structure)', async () => {
    const res = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', 'refreshToken=not-a-real-jwt');
    expect(res.status).toBe(401);
  });
});

describe('POST /api/auth/logout', () => {
  it('clears the cookie and revokes the session for a valid token', async () => {
    vi.mocked(userRepository.findByEmail).mockResolvedValue(makeUser());
    vi.mocked(userRepository.update).mockResolvedValue(makeUser());
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'analyst@example.com', password: VALID_PASSWORD });
    const setCookie = (loginRes.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('refreshToken='),
    );
    const raw = setCookie?.split(';')[0]?.split('=')[1];
    const created = vi.mocked(refreshTokenRepository.create).mock.calls.at(-1)?.[0];
    vi.mocked(refreshTokenRepository.findById).mockResolvedValue(
      makeRefreshTokenRow(created ?? {}),
    );

    const res = await request(app).post('/api/auth/logout').set('Cookie', `refreshToken=${raw}`);

    expect(res.status).toBe(200);
    const clearedCookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('refreshToken='),
    );
    expect(clearedCookie).toMatch(/refreshToken=;/);
    // Phase 8 hardening: was a bare toHaveBeenCalled() — now confirms it's
    // *this session's own* token that got revoked, not merely that revoke
    // ran at all.
    expect(refreshTokenRepository.revoke).toHaveBeenCalledWith(created?.id);
  });

  it(
    'a live-infrastructure regression: the refresh cookie set at login is actually sent to — and ' +
      "revoked by — /api/auth/logout through a real, path-scoping-aware cookie jar (supertest's " +
      'agent), not just a manually-injected Cookie header. The cookie was previously scoped to ' +
      'exactly /api/auth/refresh, a different path from /api/auth/logout, so a real browser (or ' +
      'any client that honors cookie Path attributes) never attached it to the logout request — ' +
      'logout looked like it succeeded (200) but never actually revoked the session',
    async () => {
      vi.mocked(userRepository.findByEmail).mockResolvedValue(makeUser());
      vi.mocked(userRepository.update).mockResolvedValue(makeUser());
      const agent = request.agent(app);

      await agent
        .post('/api/auth/login')
        .send({ email: 'analyst@example.com', password: VALID_PASSWORD });
      const created = vi.mocked(refreshTokenRepository.create).mock.calls.at(-1)?.[0];
      vi.mocked(refreshTokenRepository.findById).mockResolvedValue(
        makeRefreshTokenRow(created ?? {}),
      );

      // No manual Cookie header — the agent decides what to send based on
      // the real Set-Cookie attributes it received from login.
      const res = await agent.post('/api/auth/logout');

      expect(res.status).toBe(200);
      expect(refreshTokenRepository.revoke).toHaveBeenCalledWith(created?.id);
    },
  );

  it('is safe to call with no cookie at all: still 200', async () => {
    const res = await request(app).post('/api/auth/logout');
    expect(res.status).toBe(200);
  });

  it('is safe to call twice in a row', async () => {
    await request(app).post('/api/auth/logout');
    const res = await request(app).post('/api/auth/logout');
    expect(res.status).toBe(200);
  });
});

describe('GET /api/users (RBAC)', () => {
  it('rejects an unauthenticated request with 401', async () => {
    const res = await request(app).get('/api/users');
    expect(res.status).toBe(401);
  });

  it('rejects VIEWER with 403', async () => {
    const { token } = signAccessToken('user-1', 'VIEWER');
    const res = await request(app).get('/api/users').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('rejects ANALYST with 403', async () => {
    const { token } = signAccessToken('user-1', 'ANALYST');
    const res = await request(app).get('/api/users').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('allows ADMIN with 200', async () => {
    const { token } = signAccessToken('admin-1', 'ADMIN');
    vi.mocked(userRepository.list).mockResolvedValue({ users: [makeUser()], total: 1 });

    const res = await request(app).get('/api/users').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).not.toHaveProperty('passwordHash');
  });

  it('paginates using the standard {page, limit, total, totalPages} envelope (Phase 8: this previously nested users/total/page/limit inside data with no totalPages, inconsistent with every other list endpoint)', async () => {
    const { token } = signAccessToken('admin-1', 'ADMIN');
    vi.mocked(userRepository.list).mockResolvedValue({ users: [makeUser()], total: 45 });

    const res = await request(app)
      .get('/api/users?page=2&limit=20')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.pagination).toEqual({ page: 2, limit: 20, total: 45, totalPages: 3 });
  });

  it('GET /api/users/:id is also admin-only and returns a safe user', async () => {
    const { token } = signAccessToken('admin-1', 'ADMIN');
    const targetId = '11111111-1111-4111-8111-111111111111';
    vi.mocked(userRepository.findById).mockResolvedValue(makeUser({ id: targetId }));

    const res = await request(app)
      .get(`/api/users/${targetId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data.user.id).toBe(targetId);
  });

  it('GET /api/users/:id rejects a non-UUID id with 400', async () => {
    const { token } = signAccessToken('admin-1', 'ADMIN');
    const res = await request(app)
      .get('/api/users/not-a-uuid')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
  });

  it('GET /api/users/:id returns 404 for a well-formed but nonexistent id', async () => {
    const { token } = signAccessToken('admin-1', 'ADMIN');
    vi.mocked(userRepository.findById).mockResolvedValue(null);
    const res = await request(app)
      .get('/api/users/22222222-2222-4222-8222-222222222222')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });
});

describe('response/log safety', () => {
  it('never includes an Authorization or Set-Cookie-derived value inside a JSON error body', async () => {
    const res = await request(app).get('/api/users').set('Authorization', 'Bearer garbage');
    expect(JSON.stringify(res.body)).not.toMatch(/bearer|garbage/i);
  });

  // Ensures hashRefreshToken/tokenHash never equal the actual raw token
  // presented over HTTP, i.e. the DB-facing value really is a hash.
  it('a raw refresh token never equals its own stored hash', async () => {
    const raw = signRefreshToken('user-1', 'rt-x').token;
    expect(hashRefreshToken(raw)).not.toBe(raw);
  });
});
