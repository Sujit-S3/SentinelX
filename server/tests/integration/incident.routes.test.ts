import type { Incident, User } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/incident.repository');
vi.mock('../../src/repositories/incidentNote.repository');
vi.mock('../../src/repositories/user.repository');
vi.mock('../../src/services/audit.service');

import request from 'supertest';
import { createApp } from '../../src/app';
import {
  incidentRepository,
  type IncidentWithPeople,
  type IncidentWithRelations,
} from '../../src/repositories/incident.repository';
import { incidentNoteRepository } from '../../src/repositories/incidentNote.repository';
import { userRepository } from '../../src/repositories/user.repository';
import { AuditAction, recordAuditLog } from '../../src/services/audit.service';
import { signAccessToken } from '../../src/services/token.service';

function makeIncident(overrides: Partial<Incident> = {}): Incident {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    title: 'Test incident',
    description: 'Test description',
    severity: 'HIGH',
    status: 'OPEN',
    assignedToId: null,
    createdById: 'creator-1',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    resolvedAt: null,
    ...overrides,
  };
}

function makeIncidentWithPeople(overrides: Partial<Incident> = {}): IncidentWithPeople {
  return {
    ...makeIncident(overrides),
    assignedTo: null,
    createdBy: { id: 'creator-1', name: 'Creator', email: 'creator@example.com' },
  };
}

function makeIncidentWithRelations(
  overrides: Partial<IncidentWithRelations> = {},
): IncidentWithRelations {
  return {
    ...makeIncidentWithPeople(),
    alerts: [],
    notes: [],
    ...overrides,
  } as IncidentWithRelations;
}

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: '55555555-5555-4555-8555-555555555555',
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

function tokenFor(
  role: 'ADMIN' | 'ANALYST' | 'VIEWER',
  sub = `${role.toLowerCase()}-user`,
): string {
  return signAccessToken(sub, role).token;
}

const app = createApp();
const INCIDENT_ID = '44444444-4444-4444-8444-444444444444';
const TARGET_USER_ID = '55555555-5555-4555-8555-555555555555';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/incidents', () => {
  const body = {
    title: 'Manual incident',
    description: 'Investigating a report',
    severity: 'MEDIUM',
  };

  it('ADMIN can create', async () => {
    vi.mocked(incidentRepository.create).mockResolvedValue(makeIncident());
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(
      makeIncidentWithRelations(),
    );
    const res = await request(app)
      .post('/api/incidents')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send(body);
    expect(res.status).toBe(201);
  });

  it('ANALYST can create (policy: investigation/triage baseline includes incident creation)', async () => {
    vi.mocked(incidentRepository.create).mockResolvedValue(makeIncident());
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(
      makeIncidentWithRelations(),
    );
    const res = await request(app)
      .post('/api/incidents')
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send(body);
    expect(res.status).toBe(201);
  });

  it('VIEWER cannot create', async () => {
    const res = await request(app)
      .post('/api/incidents')
      .set('Authorization', `Bearer ${tokenFor('VIEWER')}`)
      .send(body);
    expect(res.status).toBe(403);
    expect(incidentRepository.create).not.toHaveBeenCalled();
  });

  it('rejects a missing title/description', async () => {
    const res = await request(app)
      .post('/api/incidents')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ severity: 'MEDIUM' });
    expect(res.status).toBe(400);
  });

  it('rejects an assignedToId at creation time (not accepted by this endpoint)', async () => {
    const res = await request(app)
      .post('/api/incidents')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ ...body, assignedToId: TARGET_USER_ID });
    expect(res.status).toBe(400);
  });

  it('unauthenticated request is rejected with 401', async () => {
    const res = await request(app).post('/api/incidents').send(body);
    expect(res.status).toBe(401);
  });
});

describe('GET /api/incidents (search)', () => {
  beforeEach(() => {
    vi.mocked(incidentRepository.list).mockResolvedValue({
      incidents: [makeIncidentWithPeople()],
      total: 1,
    });
  });

  it('ADMIN, ANALYST, and VIEWER can all list', async () => {
    for (const role of ['ADMIN', 'ANALYST', 'VIEWER'] as const) {
      const res = await request(app)
        .get('/api/incidents')
        .set('Authorization', `Bearer ${tokenFor(role)}`);
      expect(res.status).toBe(200);
    }
  });

  it('unauthenticated request is rejected with 401', async () => {
    const res = await request(app).get('/api/incidents');
    expect(res.status).toBe(401);
  });

  it('applies the status filter', async () => {
    await request(app)
      .get('/api/incidents?status=INVESTIGATING')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    const call = vi.mocked(incidentRepository.list).mock.calls.at(-1)?.[0];
    expect(call?.filters).toMatchObject({ status: 'INVESTIGATING' });
  });

  it('applies the assignedToId and createdById filters', async () => {
    await request(app)
      .get(`/api/incidents?assignedToId=${TARGET_USER_ID}&createdById=${TARGET_USER_ID}`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    const call = vi.mocked(incidentRepository.list).mock.calls.at(-1)?.[0];
    expect(call?.filters).toMatchObject({
      assignedToId: TARGET_USER_ID,
      createdById: TARGET_USER_ID,
    });
  });

  it('rejects a limit above the maximum of 100 (bounded pagination)', async () => {
    const res = await request(app)
      .get('/api/incidents?limit=500')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('rejects an arbitrary/unknown query field — no arbitrary filtering or sorting', async () => {
    const res = await request(app)
      .get('/api/incidents?sort=title&foo=bar')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });
});

describe('GET /api/incidents/:id (detail)', () => {
  it('ADMIN, ANALYST, and VIEWER can all view detail', async () => {
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(
      makeIncidentWithRelations(),
    );
    for (const role of ['ADMIN', 'ANALYST', 'VIEWER'] as const) {
      const res = await request(app)
        .get(`/api/incidents/${INCIDENT_ID}`)
        .set('Authorization', `Bearer ${tokenFor(role)}`);
      expect(res.status).toBe(200);
    }
  });

  it('returns 404 for a nonexistent incident', async () => {
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(null);
    const res = await request(app)
      .get(`/api/incidents/${INCIDENT_ID}`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`);
    expect(res.status).toBe(404);
  });

  it('returns 400 for a malformed UUID', async () => {
    const res = await request(app)
      .get('/api/incidents/not-a-uuid')
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`);
    expect(res.status).toBe(400);
  });

  it('includes associated alerts (with their events) and notes without a raw Prisma shape leaking through', async () => {
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(
      makeIncidentWithRelations({
        alerts: [
          {
            alert: {
              id: 'alert-1',
              title: 'Alert',
              severity: 'HIGH',
              status: 'ACKNOWLEDGED',
              ruleId: 'BRUTE_FORCE_LOGIN',
              createdAt: new Date(),
              events: [],
            } as never,
          },
        ],
        notes: [
          {
            id: 'note-1',
            incidentId: INCIDENT_ID,
            note: 'timeline entry',
            createdAt: new Date(),
            author: { id: 'a1', name: 'Analyst', email: 'a@example.com' },
          } as never,
        ],
      }),
    );
    const res = await request(app)
      .get(`/api/incidents/${INCIDENT_ID}`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`);
    expect(res.body.data.incident.alerts).toHaveLength(1);
    expect(res.body.data.incident.notes).toHaveLength(1);
    expect(res.body.data.incident.notes[0].content).toBe('timeline entry');
  });

  it('never exposes createdBy/assignedTo password or role fields', async () => {
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(
      makeIncidentWithRelations(),
    );
    const res = await request(app)
      .get(`/api/incidents/${INCIDENT_ID}`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`);
    expect(res.body.data.incident.createdBy).not.toHaveProperty('passwordHash');
    expect(res.body.data.incident.createdBy).not.toHaveProperty('role');
  });

  it('a Prisma/unexpected error is mapped to a safe envelope, never a raw stack trace', async () => {
    vi.mocked(incidentRepository.findByIdWithRelations).mockRejectedValue(
      new Error('raw db failure detail'),
    );
    const res = await request(app)
      .get(`/api/incidents/${INCIDENT_ID}`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`);
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('raw db failure detail');
  });
});

describe('PATCH /api/incidents/:id/status', () => {
  it('a legal transition succeeds', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident({ status: 'OPEN' }));
    vi.mocked(incidentRepository.updateStatusConditional).mockResolvedValue(1);
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(
      makeIncidentWithRelations({ status: 'INVESTIGATING' }),
    );
    const res = await request(app)
      .patch(`/api/incidents/${INCIDENT_ID}/status`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ status: 'INVESTIGATING' });
    expect(res.status).toBe(200);
  });

  it('an illegal transition is rejected with 409', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident({ status: 'OPEN' }));
    const res = await request(app)
      .patch(`/api/incidents/${INCIDENT_ID}/status`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ status: 'CONTAINED' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATE_TRANSITION');
  });

  it('CLOSED -> INVESTIGATING is rejected for ANALYST (403) but allowed for ADMIN (200)', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident({ status: 'CLOSED' }));

    const analystRes = await request(app)
      .patch(`/api/incidents/${INCIDENT_ID}/status`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ status: 'INVESTIGATING' });
    expect(analystRes.status).toBe(403);

    vi.mocked(incidentRepository.updateStatusConditional).mockResolvedValue(1);
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(
      makeIncidentWithRelations({ status: 'INVESTIGATING' }),
    );
    const adminRes = await request(app)
      .patch(`/api/incidents/${INCIDENT_ID}/status`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ status: 'INVESTIGATING' });
    expect(adminRes.status).toBe(200);
  });

  it('VIEWER cannot change status', async () => {
    const res = await request(app)
      .patch(`/api/incidents/${INCIDENT_ID}/status`)
      .set('Authorization', `Bearer ${tokenFor('VIEWER')}`)
      .send({ status: 'INVESTIGATING' });
    expect(res.status).toBe(403);
  });
});

describe('PATCH /api/incidents/:id/assign', () => {
  it('assigns to an active ANALYST', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident());
    vi.mocked(userRepository.findById).mockResolvedValue(makeUser({ role: 'ANALYST' }));
    vi.mocked(incidentRepository.updateAssignee).mockResolvedValue(makeIncident());
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(
      makeIncidentWithRelations(),
    );
    const res = await request(app)
      .patch(`/api/incidents/${INCIDENT_ID}/assign`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ userId: TARGET_USER_ID });
    expect(res.status).toBe(200);
  });

  it('rejects assignment to a VIEWER', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident());
    vi.mocked(userRepository.findById).mockResolvedValue(makeUser({ role: 'VIEWER' }));
    const res = await request(app)
      .patch(`/api/incidents/${INCIDENT_ID}/assign`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ userId: TARGET_USER_ID });
    expect(res.status).toBe(400);
  });

  it('VIEWER (caller) cannot assign incidents', async () => {
    const res = await request(app)
      .patch(`/api/incidents/${INCIDENT_ID}/assign`)
      .set('Authorization', `Bearer ${tokenFor('VIEWER')}`)
      .send({ userId: TARGET_USER_ID });
    expect(res.status).toBe(403);
  });

  it('creates an audit record for the assignment', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident());
    vi.mocked(userRepository.findById).mockResolvedValue(makeUser({ role: 'ANALYST' }));
    vi.mocked(incidentRepository.updateAssignee).mockResolvedValue(makeIncident());
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(
      makeIncidentWithRelations(),
    );
    await request(app)
      .patch(`/api/incidents/${INCIDENT_ID}/assign`)
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`)
      .send({ userId: TARGET_USER_ID });
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.INCIDENT_ASSIGNED }),
    );
  });
});

describe('POST /api/incidents/:id/notes', () => {
  it('creates a note with the authenticated caller as author', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident());
    vi.mocked(userRepository.findById).mockResolvedValue(
      makeUser({ id: 'analyst-user', name: 'Analyst', email: 'analyst@example.com' }),
    );
    vi.mocked(incidentNoteRepository.create).mockResolvedValue({
      id: 'note-1',
      incidentId: INCIDENT_ID,
      authorId: 'analyst-user',
      note: 'Found a suspicious login',
      createdAt: new Date(),
    });

    const res = await request(app)
      .post(`/api/incidents/${INCIDENT_ID}/notes`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST', 'analyst-user')}`)
      .send({ content: 'Found a suspicious login' });

    expect(res.status).toBe(201);
    expect(res.body.data.note.author.id).toBe('analyst-user');
  });

  it('the client cannot inject authorId — it is rejected as an unknown field', async () => {
    const res = await request(app)
      .post(`/api/incidents/${INCIDENT_ID}/notes`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ content: 'note text', authorId: 'someone-else' });
    expect(res.status).toBe(400);
    expect(incidentNoteRepository.create).not.toHaveBeenCalled();
  });

  it('the client cannot inject createdAt or id — rejected as unknown fields', async () => {
    const res = await request(app)
      .post(`/api/incidents/${INCIDENT_ID}/notes`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ content: 'note text', createdAt: '2020-01-01T00:00:00Z', id: 'fake-id' });
    expect(res.status).toBe(400);
  });

  it('rejects content over the maximum length', async () => {
    const res = await request(app)
      .post(`/api/incidents/${INCIDENT_ID}/notes`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ content: 'x'.repeat(10_001) });
    expect(res.status).toBe(400);
  });

  it('rejects whitespace-only content', async () => {
    const res = await request(app)
      .post(`/api/incidents/${INCIDENT_ID}/notes`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ content: '     \n\t  ' });
    expect(res.status).toBe(400);
    expect(incidentNoteRepository.create).not.toHaveBeenCalled();
  });

  it('rejects empty content', async () => {
    const res = await request(app)
      .post(`/api/incidents/${INCIDENT_ID}/notes`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ content: '' });
    expect(res.status).toBe(400);
  });

  it('creates an audit record for the note', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident());
    vi.mocked(userRepository.findById).mockResolvedValue(makeUser());
    vi.mocked(incidentNoteRepository.create).mockResolvedValue({
      id: 'note-1',
      incidentId: INCIDENT_ID,
      authorId: 'target-user',
      note: 'audited note',
      createdAt: new Date(),
    });
    await request(app)
      .post(`/api/incidents/${INCIDENT_ID}/notes`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ content: 'audited note' });
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.INCIDENT_NOTE_ADDED }),
    );
  });

  it('two separate note submissions both succeed as distinct records — notes are never deduplicated', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident());
    vi.mocked(userRepository.findById).mockResolvedValue(makeUser());
    vi.mocked(incidentNoteRepository.create)
      .mockResolvedValueOnce({
        id: 'note-1',
        incidentId: INCIDENT_ID,
        authorId: 'target-user',
        note: 'same text',
        createdAt: new Date(),
      })
      .mockResolvedValueOnce({
        id: 'note-2',
        incidentId: INCIDENT_ID,
        authorId: 'target-user',
        note: 'same text',
        createdAt: new Date(),
      });

    const first = await request(app)
      .post(`/api/incidents/${INCIDENT_ID}/notes`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ content: 'same text' });
    const second = await request(app)
      .post(`/api/incidents/${INCIDENT_ID}/notes`)
      .set('Authorization', `Bearer ${tokenFor('ANALYST')}`)
      .send({ content: 'same text' });

    expect(first.body.data.note.id).toBe('note-1');
    expect(second.body.data.note.id).toBe('note-2');
    expect(first.body.data.note.id).not.toBe(second.body.data.note.id);
  });

  it('VIEWER cannot add notes', async () => {
    const res = await request(app)
      .post(`/api/incidents/${INCIDENT_ID}/notes`)
      .set('Authorization', `Bearer ${tokenFor('VIEWER')}`)
      .send({ content: 'trying to add a note' });
    expect(res.status).toBe(403);
    expect(incidentNoteRepository.create).not.toHaveBeenCalled();
  });

  it('unauthenticated request is rejected with 401', async () => {
    const res = await request(app)
      .post(`/api/incidents/${INCIDENT_ID}/notes`)
      .send({ content: 'x' });
    expect(res.status).toBe(401);
  });
});
