import type { RefreshToken, User } from '@prisma/client';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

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

import * as authService from '../../src/services/auth.service';
import { refreshTokenRepository } from '../../src/repositories/refreshToken.repository';
import { userRepository } from '../../src/repositories/user.repository';
import { AuditAction, recordAuditLog } from '../../src/services/audit.service';
import * as loginProtection from '../../src/services/loginProtection.service';
import * as passwordService from '../../src/services/password.service';
import { hashPassword } from '../../src/services/password.service';
import { recordSecurityEvent } from '../../src/services/securityEvent.service';
import { verifyRefreshToken } from '../../src/services/token.service';
import { ConflictError } from '../../src/utils/errors';

const context = { ipAddress: '203.0.113.10', userAgent: 'vitest' };
const VALID_PASSWORD = 'correct-horse-battery-staple';
let validPasswordHash: string;

beforeAll(async () => {
  validPasswordHash = await hashPassword(VALID_PASSWORD);
});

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
    tokenHash: 'unused-unless-asserted-directly',
    userAgent: null,
    ipAddress: null,
    expiresAt: new Date(Date.now() + 60_000),
    revokedAt: null,
    replacedByTokenId: null,
    createdAt: new Date(),
    ...overrides,
  };
}

/** Drives a real login() (real password verification, real token signing)
 *  against a mocked repository layer, and returns the raw refresh token
 *  plus the row that was persisted for it — the shared setup every
 *  refresh/logout test below needs. */
async function loginValidUser(user: User) {
  vi.mocked(userRepository.findByEmail).mockResolvedValue(user);
  vi.mocked(userRepository.update).mockResolvedValue(user);
  vi.mocked(refreshTokenRepository.create).mockImplementation(async (data) =>
    makeRefreshTokenRow(data),
  );
  const result = await authService.login({ email: user.email, password: VALID_PASSWORD }, context);
  const persisted = vi.mocked(refreshTokenRepository.create).mock.calls.at(-1)?.[0];
  if (!persisted) throw new Error('test setup failed: refresh token was not persisted');
  return { ...result, persisted };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loginProtection.recordFailedLogin).mockResolvedValue({
    emailFailures: 1,
    ipFailures: 1,
    distinctEmailsFromIp: 1,
  });
  vi.mocked(loginProtection.hasReachedLockoutThreshold).mockReturnValue(false);
  vi.mocked(loginProtection.resetFailedLoginCounter).mockResolvedValue(undefined);
});

describe('register', () => {
  it('creates a VIEWER user and never trusts a client-supplied role', async () => {
    vi.mocked(userRepository.findByEmail).mockResolvedValue(null);
    vi.mocked(userRepository.create).mockResolvedValue(makeUser({ email: 'new@example.com' }));

    // Deliberately smuggling an extra `role` field to prove register()
    // ignores it — auth.service.register's own RegisterInput type doesn't
    // have a role field at all, so this has to go through as `unknown`
    // the way a real HTTP body would (Zod's .strict() is what actually
    // rejects this at the API boundary; see the HTTP-level test for that).
    const maliciousInput = {
      email: 'NEW@Example.com',
      password: 'a-long-enough-password',
      name: 'New User',
      role: 'ADMIN',
    } as unknown as authService.RegisterInput;

    const result = await authService.register(maliciousInput, context);

    expect(userRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'VIEWER', email: 'new@example.com' }),
    );
    expect(result.user.role).toBe('VIEWER');
    expect(result.user).not.toHaveProperty('passwordHash');
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.REGISTERED }),
    );
  });

  it('normalizes email (trim + lowercase) before checking/creating', async () => {
    vi.mocked(userRepository.findByEmail).mockResolvedValue(null);
    vi.mocked(userRepository.create).mockResolvedValue(makeUser());

    await authService.register(
      { email: '  Mixed.Case@Example.com  ', password: 'a-long-enough-password', name: 'X' },
      context,
    );

    expect(userRepository.findByEmail).toHaveBeenCalledWith('mixed.case@example.com');
  });

  it('rejects a duplicate email without hashing an already-doomed password', async () => {
    vi.mocked(userRepository.findByEmail).mockResolvedValue(makeUser());

    await expect(
      authService.register(
        { email: 'exists@example.com', password: 'a-long-enough-password', name: 'X' },
        context,
      ),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(userRepository.create).not.toHaveBeenCalled();
  });

  it('stores an Argon2id hash, never the plaintext password', async () => {
    vi.mocked(userRepository.findByEmail).mockResolvedValue(null);
    vi.mocked(userRepository.create).mockImplementation(async (data) =>
      makeUser(data as Partial<User>),
    );

    await authService.register(
      { email: 'hash-check@example.com', password: 'a-long-enough-password', name: 'X' },
      context,
    );

    const createArg = vi.mocked(userRepository.create).mock.calls[0]?.[0] as {
      passwordHash: string;
    };
    expect(createArg.passwordHash).toMatch(/^\$argon2id\$/);
    expect(createArg.passwordHash).not.toContain('a-long-enough-password');
  });
});

describe('login', () => {
  it('succeeds with correct credentials, returns tokens and a safe user', async () => {
    const user = makeUser();
    const { accessToken, refreshToken, user: safeUser, persisted } = await loginValidUser(user);

    expect(accessToken).toEqual(expect.any(String));
    expect(refreshToken).toEqual(expect.any(String));
    expect(safeUser.email).toBe(user.email);
    expect(safeUser).not.toHaveProperty('passwordHash');

    // The DB must never see the raw token — only its hash.
    expect(persisted.tokenHash).not.toBe(refreshToken);
    expect(persisted.tokenHash).toMatch(/^[a-f0-9]{64}$/); // sha256 hex

    expect(recordSecurityEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'LOGIN_SUCCESS' }),
    );
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.LOGIN_SUCCESS }),
    );
    expect(loginProtection.resetFailedLoginCounter).toHaveBeenCalledWith(user.email);
  });

  it('rejects an incorrect password with the generic message', async () => {
    vi.mocked(userRepository.findByEmail).mockResolvedValue(makeUser());

    await expect(
      authService.login({ email: 'analyst@example.com', password: 'wrong-password' }, context),
    ).rejects.toThrow('Invalid email or password');
  });

  it('rejects an unknown email with the exact same generic message (no enumeration)', async () => {
    vi.mocked(userRepository.findByEmail).mockResolvedValue(null);

    await expect(
      authService.login({ email: 'nobody@example.com', password: 'whatever12345' }, context),
    ).rejects.toThrow('Invalid email or password');
    // Still records signal for a nonexistent email, just against no user row.
    expect(loginProtection.recordFailedLogin).toHaveBeenCalledWith(
      'nobody@example.com',
      context.ipAddress,
    );
  });

  it('produces an identical error message for wrong-password vs unknown-email', async () => {
    async function captureMessage(email: string, password: string): Promise<string> {
      try {
        await authService.login({ email, password }, context);
        throw new Error('expected login() to reject');
      } catch (err) {
        return (err as Error).message;
      }
    }

    vi.mocked(userRepository.findByEmail).mockResolvedValueOnce(null);
    const message1 = await captureMessage('nobody@example.com', 'whatever12345');

    vi.mocked(userRepository.findByEmail).mockResolvedValueOnce(makeUser());
    const message2 = await captureMessage('analyst@example.com', 'wrong-password');

    expect(message1).toBe(message2);
  });

  it('rejects an inactive user with the generic message', async () => {
    vi.mocked(userRepository.findByEmail).mockResolvedValue(makeUser({ isActive: false }));

    await expect(
      authService.login({ email: 'analyst@example.com', password: VALID_PASSWORD }, context),
    ).rejects.toThrow('Invalid email or password');
  });

  it('rejects a locked user against a dummy hash (not the real one) and does not increment counters further', async () => {
    const future = new Date(Date.now() + 60_000);
    const user = makeUser({ lockedUntil: future });
    vi.mocked(userRepository.findByEmail).mockResolvedValue(user);
    const spy = vi.spyOn(passwordService, 'verifyPassword');

    await expect(
      authService.login({ email: 'analyst@example.com', password: VALID_PASSWORD }, context),
    ).rejects.toThrow('Invalid email or password');

    expect(loginProtection.recordFailedLogin).not.toHaveBeenCalled();
    // Verified for timing-safety (see below), but never against the
    // account's real stored hash while it's locked.
    expect(spy).toHaveBeenCalledOnce();
    const hashArgUsed = spy.mock.calls[0]?.[0];
    expect(hashArgUsed).not.toBe(user.passwordHash);
  });

  it('runs a dummy Argon2 verification on every early-rejection path, to avoid a timing oracle for account existence', async () => {
    const spy = vi.spyOn(passwordService, 'verifyPassword');

    vi.mocked(userRepository.findByEmail).mockResolvedValueOnce(null);
    await authService
      .login({ email: 'nobody@example.com', password: 'whatever12345' }, context)
      .catch(() => undefined);
    expect(spy).toHaveBeenCalledTimes(1);

    spy.mockClear();
    vi.mocked(userRepository.findByEmail).mockResolvedValueOnce(makeUser({ isActive: false }));
    await authService
      .login({ email: 'analyst@example.com', password: VALID_PASSWORD }, context)
      .catch(() => undefined);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('resets failedLoginCount/lockedUntil and records lastLoginAt/Ip on success', async () => {
    const user = makeUser();
    await loginValidUser(user);

    expect(userRepository.update).toHaveBeenCalledWith(
      user.id,
      expect.objectContaining({
        failedLoginCount: 0,
        lockedUntil: null,
        lastLoginAt: expect.any(Date),
        lastLoginIp: context.ipAddress,
      }),
    );
  });

  it('locks the account and emits MULTIPLE_FAILED_LOGINS once the threshold is reached', async () => {
    const user = makeUser();
    vi.mocked(userRepository.findByEmail).mockResolvedValue(user);
    vi.mocked(loginProtection.recordFailedLogin).mockResolvedValue({
      emailFailures: 5,
      ipFailures: 5,
      distinctEmailsFromIp: 1,
    });
    vi.mocked(loginProtection.hasReachedLockoutThreshold).mockReturnValue(true);

    await expect(
      authService.login({ email: user.email, password: 'wrong' }, context),
    ).rejects.toThrow('Invalid email or password');

    expect(userRepository.update).toHaveBeenCalledWith(
      user.id,
      expect.objectContaining({ lockedUntil: expect.any(Date) }),
    );
    expect(recordSecurityEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'MULTIPLE_FAILED_LOGINS' }),
    );
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.ACCOUNT_LOCKED }),
    );
  });
});

describe('refresh', () => {
  it('rejects when no cookie was presented', async () => {
    await expect(authService.refresh(undefined, context)).rejects.toThrow(
      'Invalid or expired refresh token',
    );
  });

  it('rejects a structurally invalid token', async () => {
    await expect(authService.refresh('not-a-jwt', context)).rejects.toThrow(
      'Invalid or expired refresh token',
    );
  });

  it('rejects cleanly when the jti has no matching DB record', async () => {
    const { refreshToken } = await loginValidUser(makeUser());
    vi.mocked(refreshTokenRepository.findById).mockResolvedValue(null);

    await expect(authService.refresh(refreshToken, context)).rejects.toThrow(
      'Invalid or expired refresh token',
    );
  });

  it('rejects an expired-but-unrevoked token', async () => {
    const { refreshToken, persisted } = await loginValidUser(makeUser());
    vi.mocked(refreshTokenRepository.findById).mockResolvedValue(
      makeRefreshTokenRow({ ...persisted, expiresAt: new Date(Date.now() - 1000) }),
    );

    await expect(authService.refresh(refreshToken, context)).rejects.toThrow(
      'Invalid or expired refresh token',
    );
  });

  it('rotates on a valid token: issues a new pair, revokes the old row, never stores the raw token', async () => {
    const user = makeUser();
    const { refreshToken, persisted } = await loginValidUser(user);
    vi.mocked(refreshTokenRepository.findById).mockResolvedValue(makeRefreshTokenRow(persisted));
    vi.mocked(userRepository.findById).mockResolvedValue(user);

    const rotated = await authService.refresh(refreshToken, context);

    expect(rotated.refreshToken).not.toBe(refreshToken);
    expect(refreshTokenRepository.revoke).toHaveBeenCalledWith(persisted.id, expect.any(String));
    const newRow = vi.mocked(refreshTokenRepository.create).mock.calls.at(-1)?.[0];
    expect(newRow?.tokenHash).not.toBe(rotated.refreshToken);
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.REFRESH_ROTATED }),
    );
  });

  it('treats a revoked (reused) token as reuse: rejects, revokes the forward chain, records UNUSUAL_ACCESS + audit', async () => {
    const user = makeUser();
    const { refreshToken, persisted } = await loginValidUser(user);
    const newId = 'rt-successor';

    vi.mocked(refreshTokenRepository.findById).mockImplementation(async (id) => {
      if (id === persisted.id) {
        return makeRefreshTokenRow({
          ...persisted,
          revokedAt: new Date(),
          replacedByTokenId: newId,
        });
      }
      if (id === newId) {
        return makeRefreshTokenRow({ id: newId, userId: user.id, revokedAt: null });
      }
      return null;
    });

    await expect(authService.refresh(refreshToken, context)).rejects.toThrow(
      'Invalid or expired refresh token',
    );

    expect(refreshTokenRepository.revoke).toHaveBeenCalledWith(newId);
    expect(recordSecurityEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'UNUSUAL_ACCESS',
        metadata: expect.objectContaining({ reason: 'refresh_token_reuse_detected' }),
      }),
    );
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.REFRESH_REUSE_DETECTED }),
    );
  });

  it('does not attribute reuse to a confirmed attacker in its recorded metadata/message', async () => {
    const user = makeUser();
    const { refreshToken, persisted } = await loginValidUser(user);
    vi.mocked(refreshTokenRepository.findById).mockResolvedValue(
      makeRefreshTokenRow({ ...persisted, revokedAt: new Date() }),
    );

    await authService.refresh(refreshToken, context).catch(() => undefined);

    const call = vi
      .mocked(recordSecurityEvent)
      .mock.calls.find((c) => c[0].type === 'UNUSUAL_ACCESS');
    const serialized = JSON.stringify(call?.[0]);
    expect(serialized?.toLowerCase()).not.toContain('attacker');
    expect(serialized).toContain('refresh_token_reuse_detected');
  });
});

describe('logout', () => {
  it('is a no-op (but still succeeds) when no cookie is presented', async () => {
    await expect(authService.logout(undefined, context)).resolves.toBeUndefined();
    expect(refreshTokenRepository.revoke).not.toHaveBeenCalled();
  });

  it('revokes the session for a valid token and audits it', async () => {
    const { refreshToken, persisted } = await loginValidUser(makeUser());
    vi.mocked(refreshTokenRepository.findById).mockResolvedValue(makeRefreshTokenRow(persisted));

    await authService.logout(refreshToken, context);

    expect(refreshTokenRepository.revoke).toHaveBeenCalledWith(persisted.id);
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.LOGOUT }),
    );
  });

  it('is safe to call repeatedly: the second call on an already-revoked token is a silent no-op', async () => {
    const { refreshToken, persisted } = await loginValidUser(makeUser());
    vi.mocked(refreshTokenRepository.findById).mockResolvedValue(makeRefreshTokenRow(persisted));
    await authService.logout(refreshToken, context);

    vi.mocked(refreshTokenRepository.findById).mockResolvedValue(
      makeRefreshTokenRow({ ...persisted, revokedAt: new Date() }),
    );
    await expect(authService.logout(refreshToken, context)).resolves.toBeUndefined();
    expect(refreshTokenRepository.revoke).toHaveBeenCalledOnce();
  });

  it('does not throw for a garbage/expired token presented at logout', async () => {
    await expect(authService.logout('garbage', context)).resolves.toBeUndefined();
    expect(refreshTokenRepository.revoke).not.toHaveBeenCalled();
  });
});

describe('token payload sanity (guards against accidental payload regressions)', () => {
  it('a refresh token round-trips to a jti matching the persisted RefreshToken id', async () => {
    const { refreshToken, persisted } = await loginValidUser(makeUser());
    const payload = verifyRefreshToken(refreshToken);
    expect(payload.jti).toBe(persisted.id);
  });
});
