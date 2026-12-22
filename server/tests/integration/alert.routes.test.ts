import type { Alert, User } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/alert.repository');
vi.mock('../../src/repositories/incident.repository');
vi.mock('../../src/repositories/user.repository');
vi.mock('../../src/services/audit.service');

import request from 'supertest';
import { createApp } from '../../src/app';
import { RULE_IDS } from '../../src/detection/ruleIds';
import { alertRepository, type AlertWithRelations } from '../../src/repositories/alert.repository';
import { incidentRepository } from '../../src/repositories/incident.repository';
import { userRepository } from '../../src/repositories/user.repository';
import { AuditAction, recordAuditLog } from '../../src/services/audit.service';
import { signAccessToken } from '../../src/services/token.service';

function makeAlert(overrides: Partial<Alert> = {}): Alert {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Test alert',
    description: 'Test description',
    severity: 'HIGH',
    status: 'OPEN',
    sourceIp: '203.0.113.7',
    ruleId: RULE_IDS.BRUTE_FORCE_LOGIN,
    dedupeKey: 'dedupe-1',
    metadata: { ipFailureCount: 12 },
    assignedToId: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    resolvedAt: null,
    ...overrides,
  };
}

function makeAlertWithRelations(overrides: Partial<AlertWithRelations> = {}): AlertWithRelations {
  return {
    ...makeAlert(),
    assignedTo: null,
    events: [
      {
        event: {
          id: '22222222-2222-4222-8222-222222222222',
          type: 'LOGIN_FAILURE',
          severity: 'LOW',
          sourceReportedSeverity: null,
          sourceIp: '203.0.113.7',
          userId: null,
          metadata: {},
          userAgent: null,
          geoCountry: null,
          geoCity: null,
          createdAt: new Date('2026-01-01T00:00:00Z'),
        },
      },
    ],
    incidents: [],
    ...overrides,
  } as AlertWithRelations;
}

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    email: 'target@example.com',
    passwordHash: 'x',
    name: 'Target User',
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
const ALERT_ID = '11111111-1111-4111-8111-111111111111';
const TARGET_USER_ID = '33333333-3333-4333-8333-333333333333';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/alerts (search)', () => {
  beforeEach(() => {
    vi.mocked(alertRepository.list).mockResolvedValue({
      alerts: [{ ...makeAlert(), assignedTo: null }],
      total: 1,
    });
  });

  it('ADMIN can list alerts', async () => {
    const res = await request(app)
      .get('/api/alerts')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it('ANALYST can list alerts', async () => {
    const res = await request(app)
      .get('/api/alerts')
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`);
    expect(res.status).toBe(200);
  });

  it('VIEWER can list alerts', async () => {
    const res = await request(app)
      .get('/api/alerts')
      .set('Authorization', `Bearer ${tokenFor('VIEWER')}`);
    expect(res.status).toBe(200);
  });

  it('unauthenticated request is rejected with 401', async () => {
    const res = await request(app).get('/api/alerts');
    expect(res.status).toBe(401);
  });

  it('applies the status filter', async () => {
    await request(app)
      .get('/api/alerts?status=ACKNOWLEDGED')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    const call = vi.mocked(alertRepository.list).mock.calls.at(-1)?.[0];
    expect(call?.filters).toMatchObject({ status: 'ACKNOWLEDGED' });
  });

  it('applies the severity filter', async () => {
    await request(app)
      .get('/api/alerts?severity=CRITICAL')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    const call = vi.mocked(alertRepository.list).mock.calls.at(-1)?.[0];
    expect(call?.filters).toMatchObject({ severity: 'CRITICAL' });
  });

  it('applies the ruleId filter', async () => {
    await request(app)
      .get('/api/alerts?ruleId=IMPOSSIBLE_TRAVEL')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    const call = vi.mocked(alertRepository.list).mock.calls.at(-1)?.[0];
    expect(call?.filters).toMatchObject({ ruleId: 'IMPOSSIBLE_TRAVEL' });
  });

  it('applies startDate/endDate filters', async () => {
    await request(app)
      .get('/api/alerts?startDate=2026-01-01T00:00:00Z&endDate=2026-01-31T23:59:59Z')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    const call = vi.mocked(alertRepository.list).mock.calls.at(-1)?.[0];
    expect(call?.filters.startDate).toBeInstanceOf(Date);
    expect(call?.filters.endDate).toBeInstanceOf(Date);
  });

  it('applies page/limit pagination', async () => {
    await request(app)
      .get('/api/alerts?page=2&limit=10')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    const call = vi.mocked(alertRepository.list).mock.calls.at(-1)?.[0];
    expect(call?.skip).toBe(10);
    expect(call?.take).toBe(10);
  });

  it('rejects a limit above the maximum of 100', async () => {
    const res = await request(app)
      .get('/api/alerts?limit=101')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('response is always newest-first — there is no client-controlled sort parameter to accept', async () => {
    const res = await request(app)
      .get('/api/alerts?sort=severity')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400); // unknown field rejected by .strict()
  });

  it('rejects an invalid status filter value with 400', async () => {
    const res = await request(app)
      .get('/api/alerts?status=NOT_REAL')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });
});

describe('GET /api/alerts/:id (detail)', () => {
  it('returns the alert with events and incident association', async () => {
    vi.mocked(alertRepository.findByIdWithRelations).mockResolvedValue(
      makeAlertWithRelations({
        incidents: [
          { incidentId: 'inc-1', incident: { id: 'inc-1', title: 'Incident', status: 'OPEN' } },
        ],
      }),
    );
    const res = await request(app)
      .get(`/api/alerts/${ALERT_ID}`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`);
    expect(res.status).toBe(200);
    expect(res.body.data.alert.events).toHaveLength(1);
    expect(res.body.data.alert.incident).toEqual({
      id: 'inc-1',
      title: 'Incident',
      status: 'OPEN',
    });
  });

  it('returns 404 for a nonexistent alert', async () => {
    vi.mocked(alertRepository.findByIdWithRelations).mockResolvedValue(null);
    const res = await request(app)
      .get(`/api/alerts/${ALERT_ID}`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`);
    expect(res.status).toBe(404);
  });

  it('returns 400 for a malformed UUID', async () => {
    const res = await request(app)
      .get('/api/alerts/not-a-uuid')
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`);
    expect(res.status).toBe(400);
  });

  it('returns null incident when the alert has not been promoted', async () => {
    vi.mocked(alertRepository.findByIdWithRelations).mockResolvedValue(makeAlertWithRelations());
    const res = await request(app)
      .get(`/api/alerts/${ALERT_ID}`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`);
    expect(res.body.data.alert.incident).toBeNull();
  });
});

describe('PATCH /api/alerts/:id/status', () => {
  it('a legal transition succeeds', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'OPEN' }));
    vi.mocked(alertRepository.updateStatusConditional).mockResolvedValue(1);
    const res = await request(app)
      .patch(`/api/alerts/${ALERT_ID}/status`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ status: 'ACKNOWLEDGED' });
    expect(res.status).toBe(200);
  });

  it('an illegal transition is rejected with 409', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'RESOLVED' }));
    const res = await request(app)
      .patch(`/api/alerts/${ALERT_ID}/status`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ status: 'OPEN' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATE_TRANSITION');
  });

  it('VIEWER cannot change status', async () => {
    const res = await request(app)
      .patch(`/api/alerts/${ALERT_ID}/status`)
      .set('Authorization', `Bearer ${tokenFor('VIEWER')}`)
      .send({ status: 'ACKNOWLEDGED' });
    expect(res.status).toBe(403);
    expect(alertRepository.updateStatusConditional).not.toHaveBeenCalled();
  });

  it('unauthenticated request is rejected with 401', async () => {
    const res = await request(app)
      .patch(`/api/alerts/${ALERT_ID}/status`)
      .send({ status: 'ACKNOWLEDGED' });
    expect(res.status).toBe(401);
  });

  it('creates an audit record on a successful transition', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'OPEN' }));
    vi.mocked(alertRepository.updateStatusConditional).mockResolvedValue(1);
    await request(app)
      .patch(`/api/alerts/${ALERT_ID}/status`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ status: 'ACKNOWLEDGED' });
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.ALERT_STATUS_CHANGED }),
    );
  });

  it('a concurrent status change is not silently overwritten (conditional update matches zero rows -> 409)', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'OPEN' }));
    vi.mocked(alertRepository.updateStatusConditional).mockResolvedValue(0);
    const res = await request(app)
      .patch(`/api/alerts/${ALERT_ID}/status`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ status: 'ACKNOWLEDGED' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('rejects an unknown field in the body', async () => {
    const res = await request(app)
      .patch(`/api/alerts/${ALERT_ID}/status`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ status: 'ACKNOWLEDGED', force: true });
    expect(res.status).toBe(400);
  });
});

describe('PATCH /api/alerts/:id/assign', () => {
  it('assigns to an active ANALYST', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert());
    vi.mocked(userRepository.findById).mockResolvedValue(makeUser({ role: 'ANALYST' }));
    vi.mocked(alertRepository.updateAssignee).mockResolvedValue(
      makeAlert({ assignedToId: TARGET_USER_ID }),
    );
    const res = await request(app)
      .patch(`/api/alerts/${ALERT_ID}/assign`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ userId: TARGET_USER_ID });
    expect(res.status).toBe(200);
  });

  it('assigns to an active ADMIN', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert());
    vi.mocked(userRepository.findById).mockResolvedValue(makeUser({ role: 'ADMIN' }));
    vi.mocked(alertRepository.updateAssignee).mockResolvedValue(
      makeAlert({ assignedToId: TARGET_USER_ID }),
    );
    const res = await request(app)
      .patch(`/api/alerts/${ALERT_ID}/assign`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ userId: TARGET_USER_ID });
    expect(res.status).toBe(200);
  });

  it('rejects assignment to a VIEWER', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert());
    vi.mocked(userRepository.findById).mockResolvedValue(makeUser({ role: 'VIEWER' }));
    const res = await request(app)
      .patch(`/api/alerts/${ALERT_ID}/assign`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ userId: TARGET_USER_ID });
    expect(res.status).toBe(400);
  });

  it('rejects a nonexistent target user', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert());
    vi.mocked(userRepository.findById).mockResolvedValue(null);
    const res = await request(app)
      .patch(`/api/alerts/${ALERT_ID}/assign`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ userId: TARGET_USER_ID });
    expect(res.status).toBe(400);
  });

  it('rejects an inactive target user', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert());
    vi.mocked(userRepository.findById).mockResolvedValue(makeUser({ isActive: false }));
    const res = await request(app)
      .patch(`/api/alerts/${ALERT_ID}/assign`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ userId: TARGET_USER_ID });
    expect(res.status).toBe(400);
  });

  it('unassigns with userId: null', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(
      makeAlert({ assignedToId: TARGET_USER_ID }),
    );
    vi.mocked(alertRepository.updateAssignee).mockResolvedValue(makeAlert({ assignedToId: null }));
    const res = await request(app)
      .patch(`/api/alerts/${ALERT_ID}/assign`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ userId: null });
    expect(res.status).toBe(200);
    expect(userRepository.findById).not.toHaveBeenCalled();
  });

  it('creates an audit record for an assignment', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert());
    vi.mocked(userRepository.findById).mockResolvedValue(makeUser({ role: 'ANALYST' }));
    vi.mocked(alertRepository.updateAssignee).mockResolvedValue(
      makeAlert({ assignedToId: TARGET_USER_ID }),
    );
    await request(app)
      .patch(`/api/alerts/${ALERT_ID}/assign`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ userId: TARGET_USER_ID });
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.ALERT_ASSIGNED }),
    );
  });

  it('VIEWER cannot assign alerts', async () => {
    const res = await request(app)
      .patch(`/api/alerts/${ALERT_ID}/assign`)
      .set('Authorization', `Bearer ${tokenFor('VIEWER')}`)
      .send({ userId: TARGET_USER_ID });
    expect(res.status).toBe(403);
  });
});

describe('POST /api/alerts/:id/promote-to-incident', () => {
  it('promotes an alert, creating a new incident (201)', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'OPEN' }));
    vi.mocked(incidentRepository.findByAlertId).mockResolvedValue(null);
    vi.mocked(incidentRepository.createWithAlert).mockResolvedValue({
      id: 'inc-1',
      title: 'x',
      description: 'x',
      severity: 'HIGH',
      status: 'OPEN',
      assignedToId: null,
      createdById: 'admin-user',
      createdAt: new Date(),
      updatedAt: new Date(),
      resolvedAt: null,
    });
    vi.mocked(alertRepository.updateStatusConditional).mockResolvedValue(1);

    const res = await request(app)
      .post(`/api/alerts/${ALERT_ID}/promote-to-incident`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`);

    expect(res.status).toBe(201);
    expect(res.body.data.incidentCreated).toBe(true);
    expect(incidentRepository.createWithAlert).toHaveBeenCalledTimes(1);
  });

  it('duplicate promotion returns the existing incident (200), not a new one', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'ACKNOWLEDGED' }));
    vi.mocked(incidentRepository.findByAlertId).mockResolvedValue({
      incidentId: 'inc-1',
      alertId: ALERT_ID,
      incident: {
        id: 'inc-1',
        title: 'x',
        description: 'x',
        severity: 'HIGH',
        status: 'OPEN',
        assignedToId: null,
        createdById: 'admin-user',
        createdAt: new Date(),
        updatedAt: new Date(),
        resolvedAt: null,
      },
    });

    const res = await request(app)
      .post(`/api/alerts/${ALERT_ID}/promote-to-incident`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`);

    expect(res.status).toBe(200);
    expect(res.body.data.incidentCreated).toBe(false);
    expect(res.body.data.incidentId).toBe('inc-1');
    expect(incidentRepository.createWithAlert).not.toHaveBeenCalled();
  });

  it('creates an audit record for the promotion', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'OPEN' }));
    vi.mocked(incidentRepository.findByAlertId).mockResolvedValue(null);
    vi.mocked(incidentRepository.createWithAlert).mockResolvedValue({
      id: 'inc-1',
      title: 'x',
      description: 'x',
      severity: 'HIGH',
      status: 'OPEN',
      assignedToId: null,
      createdById: 'admin-user',
      createdAt: new Date(),
      updatedAt: new Date(),
      resolvedAt: null,
    });
    vi.mocked(alertRepository.updateStatusConditional).mockResolvedValue(1);

    await request(app)
      .post(`/api/alerts/${ALERT_ID}/promote-to-incident`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`);

    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.ALERT_PROMOTED_TO_INCIDENT }),
    );
  });

  it('VIEWER cannot promote alerts', async () => {
    const res = await request(app)
      .post(`/api/alerts/${ALERT_ID}/promote-to-incident`)
      .set('Authorization', `Bearer ${tokenFor('VIEWER')}`);
    expect(res.status).toBe(403);
  });

  it('returns 404 for a nonexistent alert', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(null);
    const res = await request(app)
      .post(`/api/alerts/${ALERT_ID}/promote-to-incident`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`);
    expect(res.status).toBe(404);
  });
});

describe('response integrity', () => {
  it('never exposes a user password/passwordHash field on the assignee summary', async () => {
    vi.mocked(alertRepository.findByIdWithRelations).mockResolvedValue(
      makeAlertWithRelations({
        assignedTo: { id: TARGET_USER_ID, name: 'Target User', email: 'target@example.com' },
      }),
    );
    const res = await request(app)
      .get(`/api/alerts/${ALERT_ID}`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`);
    expect(res.body.data.alert.assignedTo).not.toHaveProperty('passwordHash');
    expect(res.body.data.alert.assignedTo).not.toHaveProperty('role');
  });

  it('a Prisma error is mapped to a safe error envelope, never a raw stack trace', async () => {
    vi.mocked(alertRepository.findByIdWithRelations).mockRejectedValue(
      new Error('raw db failure detail'),
    );
    const res = await request(app)
      .get(`/api/alerts/${ALERT_ID}`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`);
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('raw db failure detail');
  });
});
