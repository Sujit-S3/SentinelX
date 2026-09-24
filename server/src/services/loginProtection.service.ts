import { randomUUID } from 'node:crypto';
import { config } from '../config';
import { logger } from '../utils/logger';
import { redis } from '../utils/redisClient';

const KEY_PREFIX = 'sentinelx:auth';
/** Missing/empty email or IP collapses to one shared bucket instead of an
 *  empty-string (or otherwise degenerate) key per malformed attempt — a
 *  bounded fallback, not a new unbounded key for every weird input. */
const UNKNOWN_BUCKET = 'unknown';

function emailFailureKey(email: string): string {
  return `${KEY_PREFIX}:failures:email:${email || UNKNOWN_BUCKET}`;
}

function ipFailureKey(ip: string): string {
  return `${KEY_PREFIX}:failures:ip:${ip || UNKNOWN_BUCKET}`;
}

function ipTargetsKey(ip: string): string {
  return `${KEY_PREFIX}:targets:ip:${ip || UNKNOWN_BUCKET}`;
}

/**
 * True Redis sorted-set sliding window (not INCR+EXPIRE): each failure is
 * its own ZSET member — `${now}-${randomUUID()}`, unique per event so two
 * failures in the same millisecond never collide/overwrite each other —
 * scored by its own timestamp in ms. Counts failures whose timestamp
 * falls in [now - windowMs, now] by construction: ZREMRANGEBYSCORE prunes
 * everything strictly older than that lower bound before the new member
 * is added and the set is (re)counted, so a failure's age is always
 * measured from *now*, never from an artificial calendar-aligned bucket
 * boundary the way INCR+EXPIRE's fixed window is.
 *
 * Atomicity: MULTI/EXEC, not Lua/EVAL. Redis guarantees no other client's
 * commands interleave within a MULTI/EXEC block — the same atomicity
 * guarantee Lua scripting provides — and this sequence has no branching
 * that needs server-side conditional logic, so Lua's extra capability
 * isn't needed. MULTI/EXEC also mocks/tests as a sequence of plain
 * ioredis method calls, instead of needing to emulate a Lua interpreter
 * or the SCRIPT LOAD / EVALSHA / NOSCRIPT-retry dance in tests.
 *
 * Bounded: PEXPIRE is refreshed on every call, so a key with no further
 * failures disappears on its own once the window elapses — never an
 * unbounded/forgotten key.
 */
async function slidingWindowCount(key: string, now: number, windowMs: number): Promise<number> {
  const exclusiveCutoff = `(${now - windowMs}`;
  const member = `${now}-${randomUUID()}`;

  const results = await redis
    .multi()
    .zremrangebyscore(key, '-inf', exclusiveCutoff)
    .zadd(key, now, member)
    .pexpire(key, windowMs)
    .zcard(key)
    .exec();

  if (!results) {
    // Only happens if a WATCHed key changed (we don't use WATCH) or the
    // connection dropped mid-transaction — fail safe by reporting zero
    // failures rather than throwing out of the login flow.
    logger.error({ key }, 'Redis MULTI/EXEC for sliding-window count returned null');
    return 0;
  }

  const zcardEntry = results[3];
  if (!zcardEntry || zcardEntry[0]) {
    logger.error({ key, err: zcardEntry?.[0] }, 'Sliding-window ZCARD failed');
    return 0;
  }
  const count = Number(zcardEntry[1]);
  return Number.isFinite(count) ? count : 0;
}

export interface FailedLoginCounts {
  emailFailures: number;
  ipFailures: number;
  /** Distinct emails that have failed login from this IP recently — the
   *  raw signal a future Phase 5 "one IP -> many usernames" rule consumes.
   *  No detection/alerting logic lives here, only the counting. Tracked
   *  as a plain Redis SET refreshed on each add (deliberately unrelated
   *  to the sliding-window remediation this file is otherwise about —
   *  see docs/architecture.md). */
  distinctEmailsFromIp: number;
}

export async function recordFailedLogin(
  email: string,
  ip: string,
  now: number = Date.now(),
): Promise<FailedLoginCounts> {
  const windowMs = config.auth.lockout.windowSeconds * 1000;

  const [emailFailures, ipFailures] = await Promise.all([
    slidingWindowCount(emailFailureKey(email), now, windowMs),
    slidingWindowCount(ipFailureKey(ip), now, windowMs),
  ]);

  const targetsKey = ipTargetsKey(ip);
  await redis.sadd(targetsKey, email || UNKNOWN_BUCKET);
  await redis.expire(targetsKey, config.auth.lockout.windowSeconds);
  const distinctEmailsFromIp = await redis.scard(targetsKey);

  return { emailFailures, ipFailures, distinctEmailsFromIp };
}

/**
 * Called only on successful login. Just the email-keyed counter resets —
 * the IP-keyed counter and target set deliberately persist, since one
 * successful login doesn't mean that IP has stopped probing other accounts.
 */
export async function resetFailedLoginCounter(email: string): Promise<void> {
  await redis.del(emailFailureKey(email));
}

export function hasReachedLockoutThreshold(emailFailures: number): boolean {
  return emailFailures >= config.auth.lockout.threshold;
}
