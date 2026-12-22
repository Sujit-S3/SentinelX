import type { DetectionDispatch, SecurityEvent, User } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/securityEvent.repository');
vi.mock('../../src/repositories/user.repository');
// Rate limiting for /api/events has its own dedicated test
// (securityEvent.rateLimit.test.ts) against a real limiter with its
// Redis store swapped for an in-memory one — here it would otherwise try
// to reach a real Redis (unavailable), so it's a pass-through.
vi.mock('../../src/middleware/rateLimiter', () => ({
  createRateLimiter: () => (_req: unknown, _res: unknown, next: () => void) => next(),
  emailKeyGenerator: () => 'unused',
}));
// POST /api/events attempts an immediate, best-effort detection dispatch
// (Phase 5, reliability-remediated) after a successful create — mocked for
// the same reason as rateLimiter above: unmocked, it would construct a
// real BullMQ Queue/ioredis connection toward an unavailable Redis.
vi.mock('../../src/jobs/detectionDispatcher');

import request from 'supertest';
import { createApp } from '../../src/app';
import { dispatchImmediately } from '../../src/jobs/detectionDispatcher';
import { securityEventRepository } from '../../src/repositories/securityEvent.repository';
import type { SecurityEventWithDispatch } from '../../src/repositories/securityEvent.repository';
import { userRepository } from '../../src/repositories/user.repository';
import { signAccessToken } from '../../src/services/token.service';

function makeDispatch(overrides: Partial<DetectionDispatch> = {}): DetectionDispatch {
  return {
    id: 'dispatch-1',
    eventId: '11111111-1111-4111-8111-111111111111',
    status: 'PENDING',
    attempts: 0,
    availableAt: new Date('2026-01-01T00:00:00Z'),
    processedAt: null,
    lastError: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

function makeEvent(overrides: Partial<SecurityEvent> = {}): SecurityEventWithDispatch {
  const id = overrides.id ?? '11111111-1111-4111-8111-111111111111';
  return {
    id,
    type: 'SUSPICIOUS_IP',
    severity: 'LOW',
    sourceReportedSeverity: null,
    sourceIp: '203.0.113.7',
    userId: null,
    metadata: {},
    userAgent: null,
    geoCountry: null,
    geoCity: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
    detectionDispatch: makeDispatch({ eventId: id }),
  };
}

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'user-1',
    email: 'user@example.com',
    passwordHash: 'x',
    name: 'X',
    role: 'ANALYST',
    isActive: true,
    failedLoginCount: 0,
    lockedUntil: null,
    lastLoginAt: null,
    lastLoginIp: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function tokenFor(role: 'ADMIN' | 'ANALYST' | 'VIEWER'): string {
  return signAccessToken(`${role.toLowerCase()}-user`, role).token;
}

const app = createApp();

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/events (ingestion)', () => {
  it('ADMIN can create an event', async () => {
    vi.mocked(securityEventRepository.create).mockResolvedValue(makeEvent());
    const res = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ type: 'SUSPICIOUS_IP', sourceReportedSeverity: 'LOW', sourceIp: '203.0.113.7' });
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
  });

  it('attempts an immediate detection dispatch for the newly created event (Phase 5 hook)', async () => {
    const event = makeEvent({ id: 'evt-enqueue' });
    vi.mocked(securityEventRepository.create).mockResolvedValue(event);
    await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ type: 'SUSPICIOUS_IP', sourceIp: '203.0.113.7' });
    expect(dispatchImmediately).toHaveBeenCalledWith(event.detectionDispatch);
  });

  it('ANALYST can create an event', async () => {
    vi.mocked(securityEventRepository.create).mockResolvedValue(makeEvent());
    const res = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ type: 'SUSPICIOUS_IP' });
    expect(res.status).toBe(201);
  });

  it('VIEWER cannot create an event (read-only policy) -> 403', async () => {
    const res = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('VIEWER')}`)
      .send({ type: 'SUSPICIOUS_IP' });
    expect(res.status).toBe(403);
    expect(securityEventRepository.create).not.toHaveBeenCalled();
  });

  it('unauthenticated request -> 401', async () => {
    const res = await request(app).post('/api/events').send({ type: 'SUSPICIOUS_IP' });
    expect(res.status).toBe(401);
  });

  it('invalid event type -> 400', async () => {
    const res = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ type: 'NOT_A_REAL_TYPE' });
    expect(res.status).toBe(400);
    expect(securityEventRepository.create).not.toHaveBeenCalled();
  });

  it('accepts a userId that references a real, existing user', async () => {
    const targetUser = makeUser({ id: '11111111-1111-4111-8111-111111111111' });
    vi.mocked(userRepository.findById).mockResolvedValue(targetUser);
    vi.mocked(securityEventRepository.create).mockResolvedValue(
      makeEvent({ userId: targetUser.id }),
    );

    const res = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ type: 'SUSPICIOUS_IP', userId: targetUser.id });

    expect(res.status).toBe(201);
    expect(res.body.data.event.userId).toBe(targetUser.id);
  });

  it('invalid sourceReportedSeverity -> 400', async () => {
    const res = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ type: 'SUSPICIOUS_IP', sourceReportedSeverity: 'MEGA' });
    expect(res.status).toBe(400);
  });

  it('malformed sourceIp (when supplied) -> 400', async () => {
    const res = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ type: 'SUSPICIOUS_IP', sourceIp: 'definitely-not-an-ip' });
    expect(res.status).toBe(400);
  });

  it('invalid (malformed) userId -> 400', async () => {
    const res = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ type: 'SUSPICIOUS_IP', userId: 'not-a-uuid' });
    expect(res.status).toBe(400);
  });

  it('a well-formed but nonexistent userId -> 400, no event created', async () => {
    vi.mocked(userRepository.findById).mockResolvedValue(null);
    const res = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ type: 'SUSPICIOUS_IP', userId: '99999999-9999-4999-8999-999999999999' });
    expect(res.status).toBe(400);
    expect(securityEventRepository.create).not.toHaveBeenCalled();
  });

  it('oversized metadata rejected -> 400', async () => {
    const res = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ type: 'SUSPICIOUS_IP', metadata: { blob: 'x'.repeat(20_000) } });
    expect(res.status).toBe(400);
  });

  it('unknown request fields rejected (.strict schema)', async () => {
    const res = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ type: 'SUSPICIOUS_IP', extraField: 'nope' });
    expect(res.status).toBe(400);
  });

  it('sensitive fields cannot be injected via metadata (password/token/etc.) -> 400', async () => {
    const res = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ type: 'SUSPICIOUS_IP', metadata: { password: 'hunter2' } });
    expect(res.status).toBe(400);
  });

  it('cannot smuggle a role field to escalate authorization', async () => {
    const res = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ type: 'SUSPICIOUS_IP', role: 'ADMIN' });
    expect(res.status).toBe(400);
  });

  it('response does not expose internal data (no stack, no raw DB error)', async () => {
    vi.mocked(securityEventRepository.create).mockRejectedValue(
      new Error('connection string: postgres://user:pw@host/db'),
    );
    const res = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ type: 'SUSPICIOUS_IP' });
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/postgres:\/\/|connection string|at Object/i);
  });
});

describe('POST /api/events (severity trust boundary)', () => {
  it('rejects the old `severity` field outright — it is not a recognized body field at all', async () => {
    const res = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ type: 'SUSPICIOUS_IP', severity: 'CRITICAL' });
    expect(res.status).toBe(400); // .strict() rejects the unknown field
    expect(securityEventRepository.create).not.toHaveBeenCalled();
  });

  it('an ANALYST cannot create an authoritative CRITICAL event merely by claiming sourceReportedSeverity=CRITICAL', async () => {
    vi.mocked(securityEventRepository.create).mockImplementation(async (data) =>
      makeEvent({
        severity: data.severity,
        sourceReportedSeverity: data.sourceReportedSeverity ?? null,
      }),
    );

    const res = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ type: 'SUSPICIOUS_IP', sourceReportedSeverity: 'CRITICAL' });

    expect(res.status).toBe(201);
    expect(res.body.data.event.severity).toBe('LOW'); // authoritative, unaffected
    expect(res.body.data.event.sourceReportedSeverity).toBe('CRITICAL'); // preserved, but separate
    expect(securityEventRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ severity: 'LOW' }),
    );
  });

  it('an ADMIN gets exactly the same treatment — role does not grant authoritative-severity trust', async () => {
    vi.mocked(securityEventRepository.create).mockImplementation(async (data) =>
      makeEvent({
        severity: data.severity,
        sourceReportedSeverity: data.sourceReportedSeverity ?? null,
      }),
    );

    const res = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ type: 'SUSPICIOUS_IP', sourceReportedSeverity: 'CRITICAL' });

    expect(res.status).toBe(201);
    expect(res.body.data.event.severity).toBe('LOW');
    expect(res.body.data.event.sourceReportedSeverity).toBe('CRITICAL');
  });

  it('the response clearly distinguishes authoritative severity from the provisional claim (auditability)', async () => {
    vi.mocked(securityEventRepository.create).mockResolvedValue(
      makeEvent({ severity: 'LOW', sourceReportedSeverity: 'HIGH' }),
    );
    const res = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ type: 'SUSPICIOUS_IP', sourceReportedSeverity: 'HIGH' });

    expect(res.body.data.event).toHaveProperty('severity');
    expect(res.body.data.event).toHaveProperty('sourceReportedSeverity');
    expect(res.body.data.event.severity).not.toBe(res.body.data.event.sourceReportedSeverity);
  });

  it('omitting sourceReportedSeverity leaves it null, not defaulted to some guessed value', async () => {
    vi.mocked(securityEventRepository.create).mockResolvedValue(makeEvent());
    const res = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ type: 'SUSPICIOUS_IP' });
    expect(res.body.data.event.sourceReportedSeverity).toBeNull();
  });
});

describe('GET /api/events (search)', () => {
  it('ADMIN can search', async () => {
    vi.mocked(securityEventRepository.list).mockResolvedValue({ events: [makeEvent()], total: 1 });
    const res = await request(app)
      .get('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(200);
  });

  it('ANALYST can search', async () => {
    vi.mocked(securityEventRepository.list).mockResolvedValue({ events: [], total: 0 });
    const res = await request(app)
      .get('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`);
    expect(res.status).toBe(200);
  });

  it('VIEWER can search', async () => {
    vi.mocked(securityEventRepository.list).mockResolvedValue({ events: [], total: 0 });
    const res = await request(app)
      .get('/api/events')
      .set('Authorization', `Bearer ${tokenFor('VIEWER')}`);
    expect(res.status).toBe(200);
  });

  it('unauthenticated -> 401', async () => {
    const res = await request(app).get('/api/events');
    expect(res.status).toBe(401);
  });

  it('filters by type', async () => {
    vi.mocked(securityEventRepository.list).mockResolvedValue({ events: [], total: 0 });
    await request(app)
      .get('/api/events?type=LOGIN_FAILURE')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(securityEventRepository.list).toHaveBeenCalledWith(
      expect.objectContaining({ filters: expect.objectContaining({ type: 'LOGIN_FAILURE' }) }),
    );
  });

  it('filters by severity (the authoritative field — unambiguous, no sourceReportedSeverity filter exists)', async () => {
    vi.mocked(securityEventRepository.list).mockResolvedValue({ events: [], total: 0 });
    await request(app)
      .get('/api/events?severity=HIGH')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    const call = vi.mocked(securityEventRepository.list).mock.calls.at(-1)?.[0];
    expect(call?.filters).toEqual({ severity: 'HIGH' });
    expect(call?.filters).not.toHaveProperty('sourceReportedSeverity');
  });

  it('does not accept a sourceReportedSeverity query filter (unrecognized field, rejected)', async () => {
    const res = await request(app)
      .get('/api/events?sourceReportedSeverity=CRITICAL')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('filters by sourceIp', async () => {
    vi.mocked(securityEventRepository.list).mockResolvedValue({ events: [], total: 0 });
    await request(app)
      .get('/api/events?sourceIp=203.0.113.7')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(securityEventRepository.list).toHaveBeenCalledWith(
      expect.objectContaining({ filters: expect.objectContaining({ sourceIp: '203.0.113.7' }) }),
    );
  });

  it('filters by userId', async () => {
    vi.mocked(securityEventRepository.list).mockResolvedValue({ events: [], total: 0 });
    const userId = '11111111-1111-4111-8111-111111111111';
    await request(app)
      .get(`/api/events?userId=${userId}`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(securityEventRepository.list).toHaveBeenCalledWith(
      expect.objectContaining({ filters: expect.objectContaining({ userId }) }),
    );
  });

  it('filters by startDate', async () => {
    vi.mocked(securityEventRepository.list).mockResolvedValue({ events: [], total: 0 });
    await request(app)
      .get('/api/events?startDate=2026-01-01T00:00:00Z')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(securityEventRepository.list).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: expect.objectContaining({ startDate: new Date('2026-01-01T00:00:00Z') }),
      }),
    );
  });

  it('filters by endDate', async () => {
    vi.mocked(securityEventRepository.list).mockResolvedValue({ events: [], total: 0 });
    await request(app)
      .get('/api/events?endDate=2026-01-31T23:59:59Z')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(securityEventRepository.list).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: expect.objectContaining({ endDate: new Date('2026-01-31T23:59:59Z') }),
      }),
    );
  });

  it('combines multiple filters at once', async () => {
    vi.mocked(securityEventRepository.list).mockResolvedValue({ events: [], total: 0 });
    await request(app)
      .get('/api/events?type=LOGIN_FAILURE&severity=HIGH&sourceIp=203.0.113.7')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(securityEventRepository.list).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: expect.objectContaining({
          type: 'LOGIN_FAILURE',
          severity: 'HIGH',
          sourceIp: '203.0.113.7',
        }),
      }),
    );
  });

  it('invalid enum filter -> 400', async () => {
    const res = await request(app)
      .get('/api/events?type=NOT_REAL')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('invalid date -> 400', async () => {
    const res = await request(app)
      .get('/api/events?startDate=not-a-date')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('startDate after endDate -> 400', async () => {
    const res = await request(app)
      .get('/api/events?startDate=2026-02-01T00:00:00Z&endDate=2026-01-01T00:00:00Z')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('invalid page -> 400', async () => {
    const res = await request(app)
      .get('/api/events?page=0')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('invalid limit -> 400', async () => {
    const res = await request(app)
      .get('/api/events?limit=abc')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('limit above the maximum -> 400 (project convention: reject rather than silently clamp)', async () => {
    const res = await request(app)
      .get('/api/events?limit=1000')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('always orders newest-first (repository receives no client-controlled sort option)', async () => {
    vi.mocked(securityEventRepository.list).mockResolvedValue({ events: [], total: 0 });
    await request(app)
      .get('/api/events?sort=oldest')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .expect(400); // "sort" isn't a recognized field at all -- strict schema
  });

  it('pagination metadata is correct', async () => {
    vi.mocked(securityEventRepository.list).mockResolvedValue({
      events: [makeEvent(), makeEvent({ id: '22222222-2222-4222-8222-222222222222' })],
      total: 101,
    });
    const res = await request(app)
      .get('/api/events?page=2&limit=2')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.body.pagination).toEqual({ page: 2, limit: 2, total: 101, totalPages: 51 });
    expect(res.body.data).toHaveLength(2);
  });

  it('handles an empty result set correctly', async () => {
    vi.mocked(securityEventRepository.list).mockResolvedValue({ events: [], total: 0 });
    const res = await request(app)
      .get('/api/events')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.pagination.totalPages).toBe(0);
  });
});

describe('GET /api/events/:id', () => {
  it('valid UUID returns the event', async () => {
    vi.mocked(securityEventRepository.findById).mockResolvedValue(makeEvent());
    const res = await request(app)
      .get(`/api/events/${makeEvent().id}`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(200);
    expect(res.body.data.event.id).toBe(makeEvent().id);
  });

  it('nonexistent (but well-formed) UUID -> 404', async () => {
    vi.mocked(securityEventRepository.findById).mockResolvedValue(null);
    const res = await request(app)
      .get('/api/events/99999999-9999-4999-8999-999999999999')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(404);
  });

  it('malformed UUID -> 400', async () => {
    const res = await request(app)
      .get('/api/events/not-a-uuid')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('enforces authorization the same as search (unauthenticated -> 401)', async () => {
    const res = await request(app).get(`/api/events/${makeEvent().id}`);
    expect(res.status).toBe(401);
  });
});

describe('security', () => {
  it('rejects a wildcard/absent Authorization the same way for every /api/events route', async () => {
    const results = await Promise.all([
      request(app).post('/api/events').send({ type: 'SUSPICIOUS_IP' }),
      request(app).get('/api/events'),
      request(app).get(`/api/events/${makeEvent().id}`),
    ]);
    for (const res of results) {
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('AUTHENTICATION_ERROR');
    }
  });

  it('never trusts a role header instead of the verified JWT', async () => {
    const res = await request(app)
      .get('/api/events')
      .set('Authorization', `Bearer ${tokenFor('VIEWER')}`)
      .set('X-Role', 'ADMIN')
      .send();
    // VIEWER can search either way, so assert the *create* path instead,
    // where role actually matters:
    const createRes = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${tokenFor('VIEWER')}`)
      .set('X-Role', 'ADMIN')
      .send({ type: 'SUSPICIOUS_IP' });
    expect(res.status).toBe(200);
    expect(createRes.status).toBe(403);
  });
});
