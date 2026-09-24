import express, { type Express } from 'express';
import { MemoryStore } from 'express-rate-limit';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createRateLimiter, emailKeyGenerator } from '../../src/middleware/rateLimiter';

/**
 * rate-limit-redis drives Redis via Lua EVALSHA scripts (see its source),
 * which isn't practical to fake at the raw-command level — so these tests
 * exercise the real createRateLimiter() with its Redis store swapped for
 * express-rate-limit's own in-memory Store (a supported, documented
 * override — see middleware/rateLimiter.ts). That verifies our actual
 * limiter configuration (max/window/keyGenerator/429 shape); it does not
 * verify Redis connectivity itself, which is BLOCKED pending Docker.
 */
function buildApp(
  max: number,
  windowSeconds: number,
  keyGenerator?: (req: express.Request) => string,
): Express {
  const app = express();
  app.use(express.json());
  app.use(
    createRateLimiter({
      windowSeconds,
      max,
      keyPrefix: 'test',
      store: new MemoryStore(),
      keyGenerator,
    }),
  );
  app.get('/probe', (_req, res) => res.status(200).json({ ok: true }));
  app.post('/probe', (_req, res) => res.status(200).json({ ok: true }));
  return app;
}

describe('createRateLimiter', () => {
  it('allows requests at or under the limit', async () => {
    const app = buildApp(3, 60);
    for (let i = 0; i < 3; i++) {
      const res = await request(app).get('/probe');
      expect(res.status).toBe(200);
    }
  });

  it('returns 429 with the standard error envelope once exceeded', async () => {
    const app = buildApp(2, 60);
    await request(app).get('/probe');
    await request(app).get('/probe');
    const res = await request(app).get('/probe');

    expect(res.status).toBe(429);
    expect(res.body).toMatchObject({
      success: false,
      error: { code: 'RATE_LIMIT_EXCEEDED' },
    });
    expect(res.body.error.message).not.toMatch(/stack|localhost|redis/i);
  });

  it('sets a Retry-After header on a blocked request', async () => {
    const app = buildApp(1, 60);
    await request(app).get('/probe');
    const res = await request(app).get('/probe');

    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('isolates limits per key: two different emails each get an independent budget', async () => {
    const app = buildApp(1, 60, emailKeyGenerator);

    const resA1 = await request(app).post('/probe').send({ email: 'a@example.com' });
    expect(resA1.status).toBe(200);

    const resB1 = await request(app).post('/probe').send({ email: 'b@example.com' });
    expect(resB1.status).toBe(200); // different key — not blocked by A's usage

    const resA2 = await request(app).post('/probe').send({ email: 'a@example.com' });
    expect(resA2.status).toBe(429); // A is now over its own budget
  });
});
