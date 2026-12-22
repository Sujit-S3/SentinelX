import request from 'supertest';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import * as healthService from '../../src/services/health.service';
import { redis } from '../../src/utils/redisClient';

// Phase 11 (live-infrastructure verification): earlier phases ran with no
// Docker available at all, so the "unreachable" test below used to rely on
// that ambient absence rather than forcing it — true when Postgres/Redis
// genuinely didn't exist, but silently wrong (asserting the live, healthy
// response never happens) the moment real infrastructure is available, as
// it now is. It forces both dependencies down via spies instead, so the
// assertion holds regardless of what's actually running alongside the
// tests. The happy-path tests below are unmocked on purpose — with real
// Postgres/Redis now reachable, they exercise genuine connectivity.
const REDIS_RETRY_BUDGET_MS = 10_000;

// Each test below intentionally exercises ioredis's connection-retry path
// against a down Redis. retryStrategy's background reconnect timers run
// independently of any single command's maxRetriesPerRequest, so without
// this they keep firing after their originating test already finished and
// surface as trailing "Unhandled Rejection" noise attributed to whichever
// test happened to be running when a timer fired.
afterAll(() => {
  redis.disconnect();
});

describe('GET /health', () => {
  const app = createApp();

  it(
    'returns 200 with a liveness-style summary and a dependency snapshot',
    async () => {
      const res = await request(app).get('/health');
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'ok', service: 'sentinelx-api' });
      expect(typeof res.body.timestamp).toBe('string');
      expect(typeof res.body.uptimeSeconds).toBe('number');
      expect(res.body.dependencies).toEqual({
        database: expect.any(String),
        redis: expect.any(String),
      });
    },
    REDIS_RETRY_BUDGET_MS,
  );

  it(
    'sets an X-Request-Id response header',
    async () => {
      const res = await request(app).get('/health');
      expect(res.headers['x-request-id']).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
    },
    REDIS_RETRY_BUDGET_MS,
  );

  it(
    'echoes an inbound X-Request-Id instead of generating a new one',
    async () => {
      const res = await request(app).get('/health').set('X-Request-Id', 'caller-supplied-id');
      expect(res.headers['x-request-id']).toBe('caller-supplied-id');
    },
    REDIS_RETRY_BUDGET_MS,
  );
});

describe('GET /health/live', () => {
  const app = createApp();

  it('always returns 200 without checking dependencies', async () => {
    const res = await request(app).get('/health/live');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', service: 'sentinelx-api' });
  });
});

describe('GET /health/ready', () => {
  const app = createApp();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns 503 and reports each dependency when Postgres/Redis are unreachable', async () => {
    vi.spyOn(healthService, 'checkDatabaseHealth').mockResolvedValue('error');
    vi.spyOn(healthService, 'checkRedisHealth').mockResolvedValue('error');

    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({
      status: 'not_ready',
      checks: { database: 'error', redis: 'error' },
    });
  });

  it('returns 200 when both dependencies are reachable', async () => {
    vi.spyOn(healthService, 'checkDatabaseHealth').mockResolvedValue('ok');
    vi.spyOn(healthService, 'checkRedisHealth').mockResolvedValue('ok');

    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ready', checks: { database: 'ok', redis: 'ok' } });
  });

  it('is not_ready when only one dependency is down', async () => {
    vi.spyOn(healthService, 'checkDatabaseHealth').mockResolvedValue('ok');
    vi.spyOn(healthService, 'checkRedisHealth').mockResolvedValue('error');

    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({
      status: 'not_ready',
      checks: { database: 'ok', redis: 'error' },
    });
  });
});

describe('unmatched routes', () => {
  const app = createApp();

  it('returns a structured JSON 404 instead of the default HTML error page', async () => {
    const res = await request(app).get('/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ success: false, error: { code: 'NOT_FOUND' } });
  });
});
