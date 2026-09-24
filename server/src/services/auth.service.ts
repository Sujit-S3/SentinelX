import { randomUUID } from 'node:crypto';
import { Prisma, type RefreshToken, type User } from '@prisma/client';
import { config } from '../config';
import { refreshTokenRepository } from '../repositories/refreshToken.repository';
import { userRepository } from '../repositories/user.repository';
import { AuditAction, recordAuditLog } from './audit.service';
import {
  hasReachedLockoutThreshold,
  recordFailedLogin,
  resetFailedLoginCounter,
} from './loginProtection.service';
import { hashPassword, verifyPassword } from './password.service';
import { recordSecurityEvent } from './securityEvent.service';
import {
  hashRefreshToken,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from './token.service';
import { type SafeUser, toSafeUser } from './user.service';
import type { RequestContext } from '../types/auth';
import { AuthenticationError, ConflictError } from '../utils/errors';
import { logger } from '../utils/logger';
import { normalizeEmail } from '../utils/normalizeEmail';

const GENERIC_LOGIN_ERROR = 'Invalid email or password';
const GENERIC_REFRESH_ERROR = 'Invalid or expired refresh token';
const MAX_CHAIN_WALK = 1000;

/**
 * Rejecting for a nonexistent/inactive/locked account without ever calling
 * verifyPassword would make those responses measurably faster than a
 * wrong-password rejection (which does run Argon2, ~tens of ms) — an
 * identical JSON body doesn't help if the *timing* still tells an attacker
 * whether an email is registered. Verifying against this fixed dummy hash
 * on every such path equalizes the cost. Computed lazily (once) rather
 * than at module load, since hashing needs an await.
 */
let dummyPasswordHash: Promise<string> | undefined;
function getDummyPasswordHash(): Promise<string> {
  dummyPasswordHash ??= hashPassword('sentinelx-timing-safety-placeholder');
  return dummyPasswordHash;
}

export interface RegisterInput {
  email: string;
  password: string;
  name: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}

export interface LoginResult extends AuthTokens {
  user: SafeUser;
}

export async function register(
  input: RegisterInput,
  context: RequestContext,
): Promise<{ user: SafeUser }> {
  const email = normalizeEmail(input.email);

  const existing = await userRepository.findByEmail(email);
  if (existing) {
    throw new ConflictError('An account with this email already exists');
  }

  const passwordHash = await hashPassword(input.password);

  let user: User;
  try {
    user = await userRepository.create({
      email,
      passwordHash,
      name: input.name,
      // Never from client input: public registration can only ever create
      // a VIEWER. There is no secure bootstrap mechanism for ADMIN/ANALYST
      // in this phase — that's a deliberate scope boundary, see the Phase
      // 3 completion report.
      role: 'VIEWER',
      isActive: true,
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ConflictError('An account with this email already exists');
    }
    throw err;
  }

  await recordAuditLog({
    actorId: user.id,
    action: AuditAction.REGISTERED,
    resourceType: 'User',
    resourceId: user.id,
    ipAddress: context.ipAddress,
    userAgent: context.userAgent,
  });

  // No SecurityEvent here: none of the fixed EventType values mean "new
  // account created" (misusing e.g. UNUSUAL_ACCESS for this would give
  // Phase 5's detection logic a false signal), and the AuditLog above is
  // sufficient for this phase's accountability needs. A dedicated
  // USER_REGISTERED EventType would be reasonable if registration-abuse
  // detection becomes an actual feature later.

  return { user: toSafeUser(user) };
}

export async function login(
  input: { email: string; password: string },
  context: RequestContext,
): Promise<LoginResult> {
  const email = normalizeEmail(input.email);
  const { ipAddress, userAgent } = context;

  const user = await userRepository.findByEmail(email);

  if (!user) {
    await verifyPassword(await getDummyPasswordHash(), input.password);
    await handleLoginFailure(null, email, ipAddress, userAgent);
    throw new AuthenticationError(GENERIC_LOGIN_ERROR);
  }

  if (!user.isActive) {
    await verifyPassword(await getDummyPasswordHash(), input.password);
    await handleLoginFailure(user.id, email, ipAddress, userAgent);
    throw new AuthenticationError(GENERIC_LOGIN_ERROR);
  }

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    await verifyPassword(await getDummyPasswordHash(), input.password);
    // Already locked: record for visibility but skip the Redis counter so
    // continued hammering of a locked account can't keep re-extending it.
    await recordSecurityEvent({
      type: 'LOGIN_FAILURE',
      sourceIp: ipAddress,
      userId: user.id,
      userAgent,
      metadata: { reason: 'account_locked' },
    });
    await recordAuditLog({
      actorId: user.id,
      action: AuditAction.LOGIN_FAILURE,
      resourceType: 'User',
      resourceId: user.id,
      ipAddress,
      userAgent,
      metadata: { reason: 'account_locked' },
    });
    throw new AuthenticationError(GENERIC_LOGIN_ERROR);
  }

  const passwordValid = await verifyPassword(user.passwordHash, input.password);
  if (!passwordValid) {
    await handleLoginFailure(user.id, email, ipAddress, userAgent);
    throw new AuthenticationError(GENERIC_LOGIN_ERROR);
  }

  await resetFailedLoginCounter(email);
  const updatedUser = await userRepository.update(user.id, {
    failedLoginCount: 0,
    lockedUntil: null,
    lastLoginAt: new Date(),
    lastLoginIp: ipAddress,
  });

  await recordSecurityEvent({
    type: 'LOGIN_SUCCESS',
    sourceIp: ipAddress,
    userId: user.id,
    userAgent,
  });
  await recordAuditLog({
    actorId: user.id,
    action: AuditAction.LOGIN_SUCCESS,
    resourceType: 'User',
    resourceId: user.id,
    ipAddress,
    userAgent,
  });

  const tokens = await issueTokenPair(updatedUser, context);
  return { user: toSafeUser(updatedUser), ...tokens };
}

async function handleLoginFailure(
  userId: string | null,
  email: string,
  ipAddress: string,
  userAgent: string | null,
): Promise<void> {
  await recordSecurityEvent({ type: 'LOGIN_FAILURE', sourceIp: ipAddress, userId, userAgent });
  await recordAuditLog({
    actorId: userId,
    action: AuditAction.LOGIN_FAILURE,
    resourceType: 'User',
    resourceId: userId,
    ipAddress,
    userAgent,
  });

  const { emailFailures } = await recordFailedLogin(email, ipAddress);
  if (!userId) return; // no User row to update for a nonexistent email

  const locked = hasReachedLockoutThreshold(emailFailures);
  await userRepository.update(userId, {
    failedLoginCount: emailFailures,
    ...(locked
      ? { lockedUntil: new Date(Date.now() + config.auth.lockout.durationSeconds * 1000) }
      : {}),
  });

  if (locked) {
    await recordSecurityEvent({
      type: 'MULTIPLE_FAILED_LOGINS',
      severity: 'HIGH',
      sourceIp: ipAddress,
      userId,
      userAgent,
      metadata: { failureCount: emailFailures, windowSeconds: config.auth.lockout.windowSeconds },
    });
    await recordAuditLog({
      actorId: userId,
      action: AuditAction.ACCOUNT_LOCKED,
      resourceType: 'User',
      resourceId: userId,
      ipAddress,
      userAgent,
      metadata: { failureCount: emailFailures },
    });
  }
}

async function issueTokenPair(user: User, context: RequestContext): Promise<AuthTokens> {
  const access = signAccessToken(user.id, user.role);
  const refreshTokenId = randomUUID();
  const refresh = signRefreshToken(user.id, refreshTokenId);

  await refreshTokenRepository.create({
    id: refreshTokenId,
    userId: user.id,
    tokenHash: hashRefreshToken(refresh.token),
    expiresAt: refresh.expiresAt,
    userAgent: context.userAgent,
    ipAddress: context.ipAddress,
  });

  return {
    accessToken: access.token,
    refreshToken: refresh.token,
    refreshTokenExpiresAt: refresh.expiresAt,
  };
}

export async function refresh(
  rawRefreshToken: string | undefined,
  context: RequestContext,
): Promise<AuthTokens> {
  if (!rawRefreshToken) {
    throw new AuthenticationError(GENERIC_REFRESH_ERROR);
  }

  let payload;
  try {
    payload = verifyRefreshToken(rawRefreshToken);
  } catch {
    // Normalize to the same message as every other rejection path below —
    // signature/expiry/issuer/audience failures shouldn't read differently
    // from "token not found" or "token revoked".
    throw new AuthenticationError(GENERIC_REFRESH_ERROR);
  }

  const record = await refreshTokenRepository.findById(payload.jti);
  if (!record) {
    throw new AuthenticationError(GENERIC_REFRESH_ERROR);
  }

  if (hashRefreshToken(rawRefreshToken) !== record.tokenHash) {
    // Shouldn't happen if the JWT signature check above passed — treat as
    // invalid rather than trusting a mismatched record.
    logger.warn({ tokenId: record.id }, 'Refresh token hash mismatch despite valid signature');
    throw new AuthenticationError(GENERIC_REFRESH_ERROR);
  }

  if (record.revokedAt) {
    // Security-critical: a token we already rotated away from is being
    // presented again. Not attributed as confirmed theft — "reuse
    // detected" — but treated as compromise of this session/chain.
    await handleReuseDetected(record, context);
    throw new AuthenticationError(GENERIC_REFRESH_ERROR);
  }

  if (record.expiresAt < new Date()) {
    throw new AuthenticationError(GENERIC_REFRESH_ERROR);
  }

  const user = await userRepository.findById(record.userId);
  if (!user || !user.isActive) {
    throw new AuthenticationError(GENERIC_REFRESH_ERROR);
  }

  const access = signAccessToken(user.id, user.role);
  const newTokenId = randomUUID();
  const newRefresh = signRefreshToken(user.id, newTokenId);

  await refreshTokenRepository.create({
    id: newTokenId,
    userId: user.id,
    tokenHash: hashRefreshToken(newRefresh.token),
    expiresAt: newRefresh.expiresAt,
    userAgent: context.userAgent,
    ipAddress: context.ipAddress,
  });
  await refreshTokenRepository.revoke(record.id, newTokenId);

  await recordAuditLog({
    actorId: user.id,
    action: AuditAction.REFRESH_ROTATED,
    resourceType: 'RefreshToken',
    resourceId: record.id,
    ipAddress: context.ipAddress,
    userAgent: context.userAgent,
    metadata: { newTokenId },
  });

  return {
    accessToken: access.token,
    refreshToken: newRefresh.token,
    refreshTokenExpiresAt: newRefresh.expiresAt,
  };
}

async function handleReuseDetected(record: RefreshToken, context: RequestContext): Promise<void> {
  const revokedIds = [record.id];
  let cursor = record.replacedByTokenId;
  let steps = 0;

  while (cursor && steps < MAX_CHAIN_WALK) {
    const next = await refreshTokenRepository.findById(cursor);
    if (!next) break;
    if (!next.revokedAt) {
      await refreshTokenRepository.revoke(next.id);
    }
    revokedIds.push(next.id);
    cursor = next.replacedByTokenId;
    steps += 1;
  }

  // UNUSUAL_ACCESS is the closest fit among the fixed EventType values —
  // there is no dedicated "token reuse" type in the approved enum.
  await recordSecurityEvent({
    type: 'UNUSUAL_ACCESS',
    severity: 'HIGH',
    sourceIp: context.ipAddress,
    userId: record.userId,
    userAgent: context.userAgent,
    metadata: { reason: 'refresh_token_reuse_detected', tokenId: record.id, revokedIds },
  });

  await recordAuditLog({
    actorId: record.userId,
    action: AuditAction.REFRESH_REUSE_DETECTED,
    resourceType: 'RefreshToken',
    resourceId: record.id,
    ipAddress: context.ipAddress,
    userAgent: context.userAgent,
    metadata: { revokedIds },
  });
}

export async function logout(
  rawRefreshToken: string | undefined,
  context: RequestContext,
): Promise<void> {
  if (!rawRefreshToken) return;

  let payload;
  try {
    payload = verifyRefreshToken(rawRefreshToken);
  } catch {
    return; // invalid/expired at logout time — nothing meaningful to revoke
  }

  const record = await refreshTokenRepository.findById(payload.jti);
  if (!record || record.revokedAt) return; // already gone — idempotent

  await refreshTokenRepository.revoke(record.id);

  await recordAuditLog({
    actorId: record.userId,
    action: AuditAction.LOGOUT,
    resourceType: 'RefreshToken',
    resourceId: record.id,
    ipAddress: context.ipAddress,
    userAgent: context.userAgent,
  });
}
