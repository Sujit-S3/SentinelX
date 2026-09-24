import Redis from 'ioredis';
import { config } from '../config';
import { logger } from './logger';

const MAX_CONNECT_ATTEMPTS = 3;

/**
 * The one Redis connection for the whole application. `lazyConnect: true`
 * means no socket is opened at import time (important so unit tests can
 * import modules that reference `redis` without triggering a real network
 * connection) — server.ts calls connectRedis() explicitly during startup,
 * and (Phase 9) does so *before* app.ts — and therefore any
 * rate-limit-redis `RedisStore` that would otherwise auto-connect this
 * client on its own — is ever imported. See server.ts's dynamic
 * `import('./app.js')` comment for why that ordering matters.
 *
 * Retries are deliberately bounded: ioredis's default reconnect behavior
 * retries forever, which would make a down Redis hang health checks and
 * requests indefinitely instead of failing fast.
 */
export const redis = new Redis(config.redis.url, {
  lazyConnect: true,
  maxRetriesPerRequest: config.redis.maxRetriesPerRequest,
  connectTimeout: config.redis.connectTimeoutMs,
  retryStrategy(attempt) {
    if (attempt > MAX_CONNECT_ATTEMPTS) return null;
    return Math.min(attempt * 200, 2000);
  },
});

redis.on('error', (err) => {
  logger.error({ err }, 'Redis client error');
});

redis.on('connect', () => {
  logger.info('Redis connected');
});

redis.on('reconnecting', () => {
  logger.warn('Redis reconnecting');
});

/**
 * Phase 9 fix: `redis.connect()` rejects promptly on the first connection
 * failure, but ioredis's own `retryStrategy` reconnection timer keeps
 * firing in the background afterward regardless — entirely independent
 * of this function's caller having already caught the rejection and
 * moved on. Left alone, that background retry eventually exhausts a
 * *queued command's* `maxRetriesPerRequest` and rejects with
 * `MaxRetriesPerRequestError` on a promise nothing in application code is
 * watching for anymore — a second, genuinely unhandled rejection several
 * ticks after this function has already returned/thrown. Calling
 * `redis.disconnect()` here tells ioredis to give up for good instead of
 * continuing to retry a connection the caller has already treated as
 * fatal, which stops that background activity before it can produce that
 * second failure. This does not change connectRedis()'s observable
 * contract: it still rejects immediately on failure, so callers' existing
 * fail-fast behavior (server.ts) is unchanged.
 */
export async function connectRedis(): Promise<void> {
  if (redis.status === 'ready' || redis.status === 'connecting') return;
  try {
    await redis.connect();
  } catch (err) {
    redis.disconnect();
    throw err;
  }
}

export async function disconnectRedis(): Promise<void> {
  if (redis.status === 'end') return;
  await redis.quit();
}
