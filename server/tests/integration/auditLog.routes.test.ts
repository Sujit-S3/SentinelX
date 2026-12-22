import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/auditLog.repository');

import request from 'supertest';
import { createApp } from '../../src/app';
import type {
  AuditActorSummary,
  AuditLogWithActor,
} from '../../src/repositories/auditLog.repository';
import { auditLogRepository } from '../../src/repositories/auditLog.repository';
import { AuditAction } from '../../src/services/audit.service';
import { signAccessToken } from '../../src/services/token.service';

const ADMIN_ACTOR: AuditActorSummary = {
  id: '22222222-2222-4222-8222-222222222222',
  email: 'admin@example.com',
  name: 'Admin User',
  role: 'ADMIN',
};

function makeAuditLog(overrides: Partial<AuditLogWithActor> = {}): AuditLogWithActor {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    actorId: ADMIN_ACTOR.id,
    actor: ADMIN_ACTOR,
    action: AuditAction.LOGIN_SUCCESS,
    resourceType: 'User',
    resourceId: ADMIN_ACTOR.id,
    ipAddress: '203.0.113.7',
    userAgent: 'test-agent',
    metadata: {},
    createdAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

function tokenFor(role: 'ADMIN' | 'ANALYST' | 'VIEWER'): string {
  return signAccessToken(`${role.toLowerCase()}-user`, role).token;
}

const app = createApp();
const RESOURCE_ID = '33333333-3333-4333-8333-333333333333';
const ACTOR_ID = '44444444-4444-4444-8444-444444444444';

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auditLogRepository.list).mockResolvedValue({ logs: [makeAuditLog()], total: 1 });
});

describe('GET /api/audit-logs — RBAC', () => {
  it('1. ADMIN can query audit logs', async () => {
    const res = await request(app)
      .get('/api/audit-logs')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it('2. ANALYST is rejected with 403', async () => {
    const res = await request(app)
      .get('/api/audit-logs')
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`);
    expect(res.status).toBe(403);
    expect(auditLogRepository.list).not.toHaveBeenCalled();
  });

  it('3. VIEWER is rejected with 403', async () => {
    const res = await request(app)
      .get('/api/audit-logs')
      .set('Authorization', `Bearer ${tokenFor('VIEWER')}`);
    expect(res.status).toBe(403);
    expect(auditLogRepository.list).not.toHaveBeenCalled();
  });

  it('4. an unauthenticated request is rejected with 401', async () => {
    const res = await request(app).get('/api/audit-logs');
    expect(res.status).toBe(401);
    expect(auditLogRepository.list).not.toHaveBeenCalled();
  });
});

describe('GET /api/audit-logs — individual filters', () => {
  it('5. filters by action alone', async () => {
    await request(app)
      .get(`/api/audit-logs?action=${encodeURIComponent(AuditAction.ALERT_STATUS_CHANGED)}`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    const call = vi.mocked(auditLogRepository.list).mock.calls.at(-1)?.[0];
    expect(call?.filters).toEqual({ action: AuditAction.ALERT_STATUS_CHANGED });
  });

  it('6. filters by resourceType alone', async () => {
    await request(app)
      .get('/api/audit-logs?resourceType=Alert')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    const call = vi.mocked(auditLogRepository.list).mock.calls.at(-1)?.[0];
    expect(call?.filters).toEqual({ resourceType: 'Alert' });
  });

  it('7. filters by resourceId alone (valid UUID)', async () => {
    await request(app)
      .get(`/api/audit-logs?resourceId=${RESOURCE_ID}`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    const call = vi.mocked(auditLogRepository.list).mock.calls.at(-1)?.[0];
    expect(call?.filters).toEqual({ resourceId: RESOURCE_ID });
  });

  it('8. filters by actorId alone (valid UUID)', async () => {
    await request(app)
      .get(`/api/audit-logs?actorId=${ACTOR_ID}`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    const call = vi.mocked(auditLogRepository.list).mock.calls.at(-1)?.[0];
    expect(call?.filters).toEqual({ actorId: ACTOR_ID });
  });

  it('9. filters by startDate alone', async () => {
    await request(app)
      .get('/api/audit-logs?startDate=2026-01-01T00:00:00Z')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    const call = vi.mocked(auditLogRepository.list).mock.calls.at(-1)?.[0];
    expect(call?.filters.startDate).toBeInstanceOf(Date);
    expect(call?.filters.endDate).toBeUndefined();
  });

  it('10. filters by endDate alone', async () => {
    await request(app)
      .get('/api/audit-logs?endDate=2026-01-31T23:59:59Z')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    const call = vi.mocked(auditLogRepository.list).mock.calls.at(-1)?.[0];
    expect(call?.filters.endDate).toBeInstanceOf(Date);
    expect(call?.filters.startDate).toBeUndefined();
  });

  it('11. combines all filters together in a single request', async () => {
    await request(app)
      .get(
        `/api/audit-logs?action=${encodeURIComponent(AuditAction.INCIDENT_CREATED)}&resourceType=Incident` +
          `&resourceId=${RESOURCE_ID}&actorId=${ACTOR_ID}&startDate=2026-01-01T00:00:00Z&endDate=2026-01-31T23:59:59Z`,
      )
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    const call = vi.mocked(auditLogRepository.list).mock.calls.at(-1)?.[0];
    expect(call?.filters).toMatchObject({
      action: AuditAction.INCIDENT_CREATED,
      resourceType: 'Incident',
      resourceId: RESOURCE_ID,
      actorId: ACTOR_ID,
    });
    expect(call?.filters.startDate).toBeInstanceOf(Date);
    expect(call?.filters.endDate).toBeInstanceOf(Date);
  });
});

describe('GET /api/audit-logs — validation', () => {
  it('12. rejects startDate after endDate with 400', async () => {
    const res = await request(app)
      .get('/api/audit-logs?startDate=2026-02-01T00:00:00Z&endDate=2026-01-01T00:00:00Z')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
    expect(auditLogRepository.list).not.toHaveBeenCalled();
  });

  it('13. rejects a malformed resourceId UUID with 400', async () => {
    const res = await request(app)
      .get('/api/audit-logs?resourceId=not-a-uuid')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('14. rejects a malformed actorId UUID with 400', async () => {
    const res = await request(app)
      .get('/api/audit-logs?actorId=not-a-uuid')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('15. rejects an invalid (non-ISO) date format with 400', async () => {
    const res = await request(app)
      .get('/api/audit-logs?startDate=01-01-2026')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('16. rejects page=0 with 400', async () => {
    const res = await request(app)
      .get('/api/audit-logs?page=0')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('17. rejects limit=0 with 400', async () => {
    const res = await request(app)
      .get('/api/audit-logs?limit=0')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('18. rejects a limit above the maximum of 100 with 400', async () => {
    const res = await request(app)
      .get('/api/audit-logs?limit=101')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('19. rejects an unknown query field with 400 (.strict())', async () => {
    const res = await request(app)
      .get('/api/audit-logs?sort=action')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('20. rejects an action value outside the AuditAction allowlist with 400', async () => {
    const res = await request(app)
      .get('/api/audit-logs?action=NOT_A_REAL_ACTION')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });
});

describe('GET /api/audit-logs — pagination', () => {
  it('21. defaults to page=1, limit=50 when omitted', async () => {
    await request(app)
      .get('/api/audit-logs')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    const call = vi.mocked(auditLogRepository.list).mock.calls.at(-1)?.[0];
    expect(call?.skip).toBe(0);
    expect(call?.take).toBe(50);
  });

  it('22. applies page/limit into the correct skip/take', async () => {
    await request(app)
      .get('/api/audit-logs?page=3&limit=20')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    const call = vi.mocked(auditLogRepository.list).mock.calls.at(-1)?.[0];
    expect(call?.skip).toBe(40);
    expect(call?.take).toBe(20);
  });

  it('23. response pagination metadata matches the {page, limit, total, totalPages} convention', async () => {
    vi.mocked(auditLogRepository.list).mockResolvedValue({
      logs: [makeAuditLog(), makeAuditLog({ id: 'log-2' })],
      total: 45,
    });
    const res = await request(app)
      .get('/api/audit-logs?page=2&limit=20')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.body.pagination).toEqual({ page: 2, limit: 20, total: 45, totalPages: 3 });
  });
});

describe('GET /api/audit-logs — ordering and empty results', () => {
  it('24. results are returned newest-first (no reordering applied above the repository, which always sorts createdAt DESC)', async () => {
    const newer = makeAuditLog({ id: 'log-new', createdAt: new Date('2026-01-02T00:00:00Z') });
    const older = makeAuditLog({ id: 'log-old', createdAt: new Date('2026-01-01T00:00:00Z') });
    vi.mocked(auditLogRepository.list).mockResolvedValue({ logs: [newer, older], total: 2 });
    const res = await request(app)
      .get('/api/audit-logs')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.body.data[0].id).toBe('log-new');
    expect(res.body.data[1].id).toBe('log-old');
  });

  it('25. an empty result set is handled gracefully (200, empty array, total 0)', async () => {
    vi.mocked(auditLogRepository.list).mockResolvedValue({ logs: [], total: 0 });
    const res = await request(app)
      .get('/api/audit-logs')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.pagination).toEqual({ page: 1, limit: 50, total: 0, totalPages: 0 });
  });
});

describe('GET /api/audit-logs — response integrity', () => {
  it('26. returns the actor as exactly {id, email, name, role} — no extra User fields', async () => {
    const res = await request(app)
      .get('/api/audit-logs')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.body.data[0].actor).toEqual(ADMIN_ACTOR);
  });

  it('27. never exposes passwordHash anywhere in the response', async () => {
    const res = await request(app)
      .get('/api/audit-logs')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');
  });

  it('28. never exposes refresh-token fields (tokenHash / replacedByTokenId) in the response', async () => {
    const res = await request(app)
      .get('/api/audit-logs')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(JSON.stringify(res.body)).not.toContain('tokenHash');
    expect(JSON.stringify(res.body)).not.toContain('replacedByTokenId');
  });

  it("29. never echoes the caller's Authorization header or bearer token in the response", async () => {
    const token = tokenFor('ADMIN');
    const res = await request(app).get('/api/audit-logs').set('Authorization', `Bearer ${token}`);
    expect(JSON.stringify(res.body)).not.toContain(token);
  });

  it('30. a repository error is mapped to a safe error envelope, never a raw stack trace', async () => {
    vi.mocked(auditLogRepository.list).mockRejectedValue(new Error('raw db failure detail'));
    const res = await request(app)
      .get('/api/audit-logs')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('raw db failure detail');
  });
});
