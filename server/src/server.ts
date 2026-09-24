import 'dotenv/config';
import { config } from './config';
import { startDetectionDispatcher, stopDetectionDispatcher } from './jobs/detectionDispatcher';
import { closeDetectionQueue } from './jobs/detectionQueue';
import { startDetectionWorker, stopDetectionWorker } from './jobs/detectionWorker';
import { connectDatabase, disconnectDatabase } from './repositories/prismaClient';
import { logger } from './utils/logger';
import { connectRedis, disconnectRedis } from './utils/redisClient';

const SHUTDOWN_TIMEOUT_MS = 10_000;

/**
 * Last-resort safety net for anything that still somehow slips past the
 * specific fixes below (e.g. a future dependency with the same eager,
 * unhandled-promise pattern rate-limit-redis had — see connectRedis's own
 * doc comment and the `import('./app.js')` note below for the two concrete
 * issues Phase 9 found and fixed). Without this, an unhandled rejection
 * or uncaught exception crashes the process with a raw stack dump instead
 * of the intended graceful fatal-log + exit.
 */
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception');
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'Unhandled promise rejection');
  process.exit(1);
});

async function main(): Promise<void> {
  try {
    await connectDatabase();
    await connectRedis();
  } catch (err) {
    logger.fatal({ err }, 'Failed to connect to required infrastructure during startup');
    process.exit(1);
  }

  // Same process as the HTTP server for this phase — see jobs/
  // detectionWorker.ts. Uses its own Redis connection (BullMQ's
  // requirements are incompatible with the shared `redis` singleton), so
  // this doesn't depend on connectRedis() above beyond startup ordering.
  startDetectionWorker();
  // Started after the worker: the dispatcher's job is to feed BullMQ, so
  // there's no benefit to it running before something exists to consume
  // what it enqueues. Guarantees eventual detection processing for any
  // SecurityEvent whose immediate dispatch attempt didn't land (see
  // jobs/detectionDispatcher.ts) — independent of Postgres/Redis having
  // been reachable at that moment, only at *this* one.
  startDetectionDispatcher();

  /**
   * Phase 9 fix: dynamically imported here — deliberately *not* a static
   * top-level `import { createApp } from './app'` the way this line used
   * to read. `app.ts` transitively imports every route file, and several
   * (routes/auth.routes.ts, routes/securityEvent.routes.ts) construct a
   * rate limiter at module-import time via middleware/rateLimiter.ts's
   * `createRateLimiter()`, which constructs a `rate-limit-redis`
   * `RedisStore`. That store's constructor fires two Lua-script-preload
   * commands (`this.incrementScriptSha = this.loadIncrementScript()`,
   * likewise for `getScriptSha`) that it neither awaits nor attaches a
   * `.catch()` to — a bug in that dependency, not something this
   * codebase can fix by changing how it calls `sendCommand`. If Redis
   * isn't already connected at that exact moment, ioredis's implicit
   * auto-connect-on-command kicks in and can reject before anything is
   * listening for it, which was the actual, empirically-traced source of
   * the unhandled-rejection crash the Phase 8 report flagged — not
   * connectRedis() above, which already rejects (and now also cleanly
   * disconnects) correctly on its own.
   *
   * A static top-level import is resolved before *any* of this file's
   * own code runs, including the connectRedis() call above — so it's
   * structurally impossible for a static import to wait for that
   * connection. Deferring the import to here, after connectDatabase()/
   * connectRedis() have already settled (or this function has already
   * exited above), guarantees every RedisStore is constructed only once
   * `redis.status === 'ready'` — its eager preload commands succeed
   * immediately instead of racing an unfinished connection.
   */
  const { createApp } = await import('./app.js');
  const app = createApp();
  const server = app.listen(config.server.port, () => {
    logger.info(`SentinelX API listening on port ${config.server.port} [${config.env.nodeEnv}]`);
  });

  let shuttingDown = false;

  async function shutdown(signal: string): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`Received ${signal}, shutting down gracefully`);

    const forceExitTimer = setTimeout(() => {
      logger.error('Graceful shutdown timed out, forcing exit');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExitTimer.unref();

    server.close(() => {
      void (async () => {
        try {
          // Stop scheduling new work first (the dispatcher would otherwise
          // keep sweeping and claiming rows while everything downstream is
          // being torn down) — then Worker.close() waits for any in-flight
          // job to finish before resolving, so closing the queue and
          // disconnecting the database only happen once nothing is still
          // using them.
          stopDetectionDispatcher();
          await stopDetectionWorker();
          await closeDetectionQueue();
          await disconnectDatabase();
          await disconnectRedis();
          clearTimeout(forceExitTimer);
          logger.info('Shutdown complete');
          process.exit(0);
        } catch (err) {
          logger.error({ err }, 'Error during shutdown');
          process.exit(1);
        }
      })();
    });
  }

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

void main();
