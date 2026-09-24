import IORedis from 'ioredis';
import { config } from '../config';
import { logger } from '../utils/logger';

/**
 * BullMQ requires `maxRetriesPerRequest: null` on any connection handed to
 * a Worker/QueueEvents (their blocking commands must not have a
 * request-level retry cap — BullMQ throws at construction time otherwise).
 * That's incompatible with utils/redisClient.ts's shared `redis` singleton,
 * which deliberately bounds retries for the rest of the app's
 * request/response commands. Each BullMQ component gets its own connection
 * via this factory instead of reusing that singleton.
 *
 * No bounded `retryStrategy` here, unlike the shared singleton — a
 * background worker is *meant* to keep retrying indefinitely and recover
 * automatically once Redis comes back, unlike a foreground HTTP request,
 * which should fail fast rather than hang. Changing that reconnection
 * policy would be a real behavioral change to how detection recovers from
 * a Redis outage, not a bug fix — out of scope here (see docs/architecture.md's
 * "Detection Reliability & Dispatch" for why the dispatcher/outbox pattern
 * already tolerates Redis being down for a while).
 *
 * The `.on('error', ...)` handler below is the actual fix (Phase 9): a raw
 * ioredis client with zero listeners for its 'error' event makes Node
 * treat that event as an uncaught exception the moment Redis is
 * unreachable — Node's EventEmitter contract specifically singles out
 * 'error' for this, unlike every other event name. Both BullMQ
 * connections (Worker in detectionWorker.ts, Queue in detectionQueue.ts)
 * were constructed via this factory with no listener at all, which is
 * what actually produced the unhandled-rejection crash noted in the
 * Phase 8 report — not the shared `redis` singleton, which already had
 * its own handler in utils/redisClient.ts.
 */
export function createBullMQConnection(): IORedis {
  const connection = new IORedis(config.redis.url, {
    maxRetriesPerRequest: null,
    connectTimeout: config.redis.connectTimeoutMs,
  });
  connection.on('error', (err) => {
    logger.error({ err }, 'BullMQ Redis connection error');
  });
  return connection;
}
