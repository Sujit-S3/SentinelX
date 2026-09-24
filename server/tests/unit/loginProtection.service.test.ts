import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A faithful in-memory Redis double for the ZSET + MULTI/EXEC commands
 * loginProtection.service.ts actually issues — this tests the real Redis
 * interaction abstraction (ZREMRANGEBYSCORE/ZADD/PEXPIRE/ZCARD semantics,
 * replayed atomically via .exec() the same way a real MULTI/EXEC would
 * apply them), not a reimplementation of the windowing math in JS. Real
 * Redis itself is unavailable in this environment (Docker not installed —
 * see docs/database-schema.md); that remains unverified live.
 */
const state = vi.hoisted(() => ({
  zsets: new Map<string, Map<string, number>>(),
  sets: new Map<string, Set<string>>(),
  ttlMs: new Map<string, number>(),
}));

function getZset(key: string): Map<string, number> {
  let z = state.zsets.get(key);
  if (!z) {
    z = new Map();
    state.zsets.set(key, z);
  }
  return z;
}

function parseBound(bound: string | number): { value: number; exclusive: boolean } {
  const raw = String(bound);
  if (raw === '-inf') return { value: -Infinity, exclusive: false };
  if (raw === '+inf') return { value: Infinity, exclusive: false };
  const exclusive = raw.startsWith('(');
  return { value: Number(exclusive ? raw.slice(1) : raw), exclusive };
}

vi.mock('../../src/utils/redisClient', () => ({
  redis: {
    multi: vi.fn(() => {
      const ops: Array<() => [Error | null, unknown]> = [];
      const chain = {
        zremrangebyscore: vi.fn((key: string, min: string | number, max: string | number) => {
          ops.push(() => {
            const z = getZset(key);
            const lo = parseBound(min);
            const hi = parseBound(max);
            let removed = 0;
            for (const [member, score] of [...z.entries()]) {
              const aboveLo = lo.exclusive ? score > lo.value : score >= lo.value;
              const belowHi = hi.exclusive ? score < hi.value : score <= hi.value;
              if (aboveLo && belowHi) {
                z.delete(member);
                removed++;
              }
            }
            return [null, removed];
          });
          return chain;
        }),
        zadd: vi.fn((key: string, score: number, member: string) => {
          ops.push(() => {
            const z = getZset(key);
            const isNew = !z.has(member);
            z.set(member, score);
            return [null, isNew ? 1 : 0];
          });
          return chain;
        }),
        pexpire: vi.fn((key: string, ms: number) => {
          ops.push(() => {
            state.ttlMs.set(key, ms);
            return [null, 1];
          });
          return chain;
        }),
        zcard: vi.fn((key: string) => {
          ops.push(() => [null, getZset(key).size]);
          return chain;
        }),
        exec: vi.fn(async () => ops.map((op) => op())),
      };
      return chain;
    }),
    sadd: vi.fn(async (key: string, member: string) => {
      const s = state.sets.get(key) ?? new Set<string>();
      const before = s.size;
      s.add(member);
      state.sets.set(key, s);
      return s.size - before;
    }),
    expire: vi.fn(async (key: string, seconds: number) => {
      state.ttlMs.set(key, seconds * 1000);
      return 1;
    }),
    scard: vi.fn(async (key: string) => state.sets.get(key)?.size ?? 0),
    del: vi.fn(async (key: string) => (state.zsets.delete(key) ? 1 : 0)),
  },
}));

import { config } from '../../src/config';
import { redis } from '../../src/utils/redisClient';
import {
  hasReachedLockoutThreshold,
  recordFailedLogin,
  resetFailedLoginCounter,
} from '../../src/services/loginProtection.service';

beforeEach(() => {
  state.zsets.clear();
  state.sets.clear();
  state.ttlMs.clear();
  vi.clearAllMocks();
});

const WINDOW_MS = config.auth.lockout.windowSeconds * 1000;

describe('recordFailedLogin (sliding window)', () => {
  it('counts a failure inside the window', async () => {
    const now = 1_000_000;
    const result = await recordFailedLogin('user@example.com', '203.0.113.5', now);
    expect(result.emailFailures).toBe(1);
    expect(result.ipFailures).toBe(1);
  });

  it('removes a failure once it falls outside the window and keeps a newer one', async () => {
    const t0 = 1_000_000;
    await recordFailedLogin('user@example.com', '203.0.113.5', t0);

    // Just inside the window: both failures present.
    const stillInWindow = await recordFailedLogin(
      'user@example.com',
      '203.0.113.5',
      t0 + WINDOW_MS - 1,
    );
    expect(stillInWindow.emailFailures).toBe(2);

    // Now push past the window relative to t0: the t0 failure ages out.
    const afterWindow = await recordFailedLogin(
      'user@example.com',
      '203.0.113.5',
      t0 + WINDOW_MS + 1,
    );
    // t0 is now (WINDOW_MS + 1) ms old -> outside; the second failure
    // (at t0 + WINDOW_MS - 1) is (2) ms old -> still inside; plus this one.
    expect(afterWindow.emailFailures).toBe(2);
  });

  it('ages a failure out based on true elapsed time from now, not a calendar-aligned reset', async () => {
    // The exact failure mode INCR+EXPIRE has: an INCR+EXPIRE "fixed"
    // window resets its whole counter to 0 the instant the key's TTL
    // elapses, discarding all history regardless of how recently the
    // last failure actually happened — a burst that straddles that reset
    // point can look like two separate small bursts instead of one
    // continuous one. A true sliding window has no such reset instant:
    // each failure's age is always measured individually from `now`.
    //
    // Two failures 1s apart; checked 500ms after the window (relative to
    // the *first* failure) has elapsed but well before it has elapsed
    // relative to the *second*:
    //   failureA at t=0
    //   failureB at t=1_000                    (1s after A)
    //   checkAt  at t=WINDOW_MS + 500           (WINDOW_MS + 500ms after A,
    //                                             WINDOW_MS - 500ms after B)
    // At checkAt, A (now WINDOW_MS + 500ms old) must be pruned; B (now
    // WINDOW_MS - 500ms old) must still count.
    const email = 'boundary@example.com';
    const ip = '198.51.100.20';
    const failureA = 0;
    const failureB = 1_000;
    const checkAt = WINDOW_MS + 500;

    await recordFailedLogin(email, ip, failureA);
    const afterB = await recordFailedLogin(email, ip, failureB);
    expect(afterB.emailFailures).toBe(2); // both A and B still within window at t=1_000

    const atCheck = await recordFailedLogin(email, ip, checkAt);
    // Only B (still inside the window) plus this new failure — A must be
    // gone. If this were INCR+EXPIRE and the key happened to have expired
    // and been recreated between failureB and checkAt, this would
    // undercount to 1; if it never expired, a naive read could
    // overcount to 3 by still including A. Either wrong answer fails this
    // assertion — only the true sliding-window count (2) passes.
    expect(atCheck.emailFailures).toBe(2);
  });

  it('email and IP counters are independent', async () => {
    await recordFailedLogin('a@example.com', '203.0.113.1', 1000);
    await recordFailedLogin('b@example.com', '203.0.113.1', 1000); // same IP, different email
    const result = await recordFailedLogin('a@example.com', '203.0.113.2', 1000); // same email, different IP

    expect(result.emailFailures).toBe(2); // a@example.com's 2nd failure
    expect(result.ipFailures).toBe(1); // first failure from .2
  });

  it('tracks distinct emails targeted from one IP', async () => {
    await recordFailedLogin('victim1@example.com', '198.51.100.9', 1000);
    await recordFailedLogin('victim2@example.com', '198.51.100.9', 1000);
    const result = await recordFailedLogin('victim3@example.com', '198.51.100.9', 1000);
    expect(result.distinctEmailsFromIp).toBe(3);
  });

  it('sets a TTL (PEXPIRE) on every write, so keys are never unbounded', async () => {
    await recordFailedLogin('user@example.com', '203.0.113.5', 1000);
    expect(state.ttlMs.get('sentinelx:auth:failures:email:user@example.com')).toBe(WINDOW_MS);
    expect(state.ttlMs.get('sentinelx:auth:failures:ip:203.0.113.5')).toBe(WINDOW_MS);
  });

  it('does not create a pathological per-attempt key for empty/malformed IP input', async () => {
    await recordFailedLogin('user@example.com', '', 1000);
    await recordFailedLogin('user2@example.com', '', 1000);
    // Both land in the same bounded "unknown" bucket, not two distinct
    // empty-string-derived keys.
    expect(state.zsets.has('sentinelx:auth:failures:ip:unknown')).toBe(true);
    expect(state.zsets.has('sentinelx:auth:failures:ip:')).toBe(false);
  });

  it('uses an atomic Redis transaction (MULTI/EXEC), not separate unguarded commands', async () => {
    await recordFailedLogin('user@example.com', '203.0.113.5', 1000);
    // Two calls (email key + IP key), each opening exactly one transaction
    // that bundles the prune+add+expire+count sequence — this is the
    // property that actually prevents the race the remediation brief
    // describes (two requests each reading, then both writing based on a
    // stale read). Real Redis guarantees no other client's commands can
    // interleave inside a MULTI/EXEC block.
    expect(redis.multi).toHaveBeenCalledTimes(2);
  });

  it('concurrent recordFailedLogin calls for the same key all count, with no lost updates', async () => {
    // Honest limitation: this mock's .exec() has no internal await, so
    // under Vitest's single-threaded JS, Promise.all here can't actually
    // interleave two calls' critical sections the way two real client
    // connections racing against real Redis could — true interleaving
    // safety comes from Redis's own MULTI/EXEC guarantee, which the test
    // above confirms this code path actually uses. What this test does
    // verify: the data ends up correct (no calls silently overwrite or
    // drop another's increment) when many calls target the same key.
    const now = 5000;
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        recordFailedLogin('concurrent@example.com', '203.0.113.99', now),
      ),
    );
    const finalCounts = results.map((r) => r.emailFailures);
    expect(Math.max(...finalCounts)).toBe(10);
    expect(new Set(finalCounts).size).toBe(10); // each call observed a distinct, incrementing count
  });

  it('never sends a password or token as a Redis member/key', async () => {
    await recordFailedLogin('user@example.com', '203.0.113.5', 1000);
    const calls = [
      ...vi.mocked(redis.sadd).mock.calls.flat(),
      ...vi.mocked(redis.expire).mock.calls.flat(),
    ];
    expect(JSON.stringify(calls)).not.toMatch(/password|bearer|refresh.?token/i);
  });
});

describe('resetFailedLoginCounter', () => {
  it('clears only the email counter, not the IP counter or target set', async () => {
    await recordFailedLogin('user@example.com', '203.0.113.5', 1000);
    await recordFailedLogin('user@example.com', '203.0.113.5', 1000);

    await resetFailedLoginCounter('user@example.com');

    const after = await recordFailedLogin('user@example.com', '203.0.113.5', 1000);
    expect(after.emailFailures).toBe(1); // reset back down
    expect(after.ipFailures).toBe(3); // IP counter was never reset
    expect(after.distinctEmailsFromIp).toBe(1); // target set survives too
  });
});

describe('hasReachedLockoutThreshold', () => {
  it('is false below the configured threshold and true at/above it', () => {
    expect(hasReachedLockoutThreshold(config.auth.lockout.threshold - 1)).toBe(false);
    expect(hasReachedLockoutThreshold(config.auth.lockout.threshold)).toBe(true);
    expect(hasReachedLockoutThreshold(config.auth.lockout.threshold + 1)).toBe(true);
  });
});
