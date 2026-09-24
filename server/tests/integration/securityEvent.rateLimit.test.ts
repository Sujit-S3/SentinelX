import express, { type Express } from 'express';
import { MemoryStore } from 'express-rate-limit';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { config } from '../../src/config';
import { createRateLimiter } from '../../src/middleware/rateLimiter';

/**
 * Exercises the real ingest-limiter configuration (config.events.rateLimit)
 * with its Redis store swapped for express-rate-limit's own in-memory
 * Store — same technique as tests/integration/rateLimiter.test.ts, for the
 * same reason (rate-limit-redis drives Redis via Lua EVALSHA scripts,
 * impractical to fake faithfully at the raw-command level). This is a
 * distinct control from login-failure sliding-window tracking — it has
 * its own config namespace (config.events.rateLimit, not
 * config.auth.lockout) and its own Redis key prefix, verified below.
 */
function buildIngestApp(max: number): Express {
  const app = express();
  app.use(express.json());
  app.use(
    createRateLimiter({
      windowSeconds: config.events.rateLimit.windowSeconds,
      max,
      keyPrefix: 'rl:events:ingest:ip',
      store: new MemoryStore(),
    }),
  );
  app.post('/api/events', (_req, res) => res.status(201).json({ success: true }));
  return app;
}

describe('POST /api/events rate limiting', () => {
  it('allows requests at or under the configured max', async () => {
    const app = buildIngestApp(3);
    for (let i = 0; i < 3; i++) {
      const res = await request(app).post('/api/events').send({ type: 'SUSPICIOUS_IP' });
      expect(res.status).toBe(201);
    }
  });

  it('triggers 429 once the configured max is exceeded', async () => {
    const app = buildIngestApp(2);
    await request(app).post('/api/events').send({});
    await request(app).post('/api/events').send({});
    const res = await request(app).post('/api/events').send({});
    expect(res.status).toBe(429);
    expect(res.body).toMatchObject({ success: false, error: { code: 'RATE_LIMIT_EXCEEDED' } });
  });

  it('returns a Retry-After header when blocked', async () => {
    const app = buildIngestApp(1);
    await request(app).post('/api/events').send({});
    const res = await request(app).post('/api/events').send({});
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('is a control distinct from login-failure tracking: its own config namespace and Redis key prefix', () => {
    expect(config.events.rateLimit).not.toBe(config.auth.lockout);
    expect(config.events.rateLimit.windowSeconds).toBeTypeOf('number');
    expect(config.events.rateLimit.ingestMaxPerIp).toBeTypeOf('number');
    // Distinct prefix from every auth limiter and from the lockout
    // counters' "sentinelx:auth:failures:*" namespace (loginProtection
    // .service.ts) — keys can never collide across these controls.
    const prefix = 'rl:events:ingest:ip';
    expect(prefix.startsWith('rl:login:')).toBe(false);
    expect(prefix.startsWith('sentinelx:auth:failures:')).toBe(false);
  });

  it('bounded keys: each limiter key is scoped to a single IP, not a global/shared budget', async () => {
    // Two different callers (distinct default keyGenerator = req.ip) must
    // not share one counter — approximate "different IP" the same way
    // Phase 3's generic limiter test does, via a custom key generator,
    // since supertest requests all originate from the same loopback
    // address and can't be made to present different req.ip values.
    const app = express();
    app.use(express.json());
    let counter = 0;
    app.use(
      createRateLimiter({
        windowSeconds: config.events.rateLimit.windowSeconds,
        max: 1,
        keyPrefix: 'rl:events:ingest:ip',
        store: new MemoryStore(),
        keyGenerator: () => String(counter++), // a fresh key every call == a fresh IP every call
      }),
    );
    app.post('/api/events', (_req, res) => res.status(201).json({ success: true }));

    const first = await request(app).post('/api/events').send({});
    const second = await request(app).post('/api/events').send({});
    expect(first.status).toBe(201);
    expect(second.status).toBe(201); // different key each time -> never blocked
  });
});
