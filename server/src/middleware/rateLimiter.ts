import { rateLimit, type RateLimitRequestHandler, type Store } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import type { Request } from 'express';
import { redis } from '../utils/redisClient';
import { normalizeEmail } from '../utils/normalizeEmail';

type RedisCommandReply = string | number | boolean | Array<string | number | boolean>;
/** ioredis's `.call` has dozens of auto-generated per-command overloads
 *  that don't line up with rate-limit-redis's generic (...args: string[])
 *  shape; this local view is the actual subset we use. */
type RawRedisCommand = (...args: string[]) => Promise<RedisCommandReply>;

export interface RateLimiterOptions {
  windowSeconds: number;
  max: number;
  /** Redis key prefix — must be unique per limiter instance so the IP and
   *  email limiters on the same route don't share counters. */
  keyPrefix: string;
  keyGenerator?: (req: Request) => string;
  /** Overridable so tests can substitute express-rate-limit's own
   *  in-memory Store instead of needing a real Redis — this changes
   *  nothing about production, which never sets it and always gets the
   *  Redis-backed store below. */
  store?: Store;
}

/**
 * Redis-backed so limits are enforced across all server instances, not
 * per-process. Each call creates an independent limiter/store; stacking
 * an IP-keyed and an email-keyed limiter on the same route (see
 * routes/auth.routes.ts) is what prevents bypassing rate limiting by
 * varying only one identifier — see docs/architecture.md.
 */
export function createRateLimiter(opts: RateLimiterOptions): RateLimitRequestHandler {
  return rateLimit({
    windowMs: opts.windowSeconds * 1000,
    limit: opts.max,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: opts.keyGenerator ?? ((req) => req.ip ?? 'unknown'),
    handler: (req, res) => {
      res.status(429).json({
        success: false,
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many requests, please try again later.',
          requestId: typeof req.id === 'string' ? req.id : undefined,
        },
      });
    },
    store:
      opts.store ??
      new RedisStore({
        prefix: opts.keyPrefix,
        sendCommand: redis.call.bind(redis) as unknown as RawRedisCommand,
      }),
  });
}

/** Keys by the normalized email in the request body — same normalization
 *  used everywhere else (login, registration, lockout counters). */
export function emailKeyGenerator(req: Request): string {
  const email = req.body as { email?: unknown } | undefined;
  return typeof email?.email === 'string' ? normalizeEmail(email.email) : 'unknown';
}
