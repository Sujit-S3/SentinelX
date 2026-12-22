import type { Incident, User } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/incident.repository');
vi.mock('../../src/repositories/incidentNote.repository');
vi.mock('../../src/repositories/user.repository');
vi.mock('../../src/services/audit.service');

import {
  incidentRepository,
  type IncidentWithPeople,
  type IncidentWithRelations,
} from '../../src/repositories/incident.repository';
import { incidentNoteRepository } from '../../src/repositories/incidentNote.repository';
import { userRepository } from '../../src/repositories/user.repository';
import { AuditAction, recordAuditLog } from '../../src/services/audit.service';
import {
  addIncidentNote,
  assignIncident,
  changeIncidentStatus,
  createIncident,
  getIncidentById,
  isLegalIncidentTransition,
  listIncidents,
} from '../../src/services/incident.service';
import type { AuthenticatedUser, RequestContext } from '../../src/types/auth';
import {
  AuthorizationError,
  ConflictError,
  InvalidStateTransitionError,
  NotFoundError,
  ValidationError,
} from '../../src/utils/errors';

function makeIncident(overrides: Partial<Incident> = {}): Incident {
  return {
    id: 'incident-1',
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
    id: 'user-1',
    email: 'analyst@example.com',
    passwordHash: 'x',
    name: 'Analyst',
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

const analystActor: AuthenticatedUser = { id: 'actor-1', role: 'ANALYST' };
const adminActor: AuthenticatedUser = { id: 'admin-1', role: 'ADMIN' };
const context: RequestContext = { ipAddress: '203.0.113.99', userAgent: 'vitest' };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('isLegalIncidentTransition (Phase 6 state machine)', () => {
  it.each([
    ['OPEN', 'INVESTIGATING', true],
    ['OPEN', 'RESOLVED', true],
    ['OPEN', 'CLOSED', true],
    ['OPEN', 'CONTAINED', false],
    ['INVESTIGATING', 'OPEN', true],
    ['INVESTIGATING', 'CONTAINED', true],
    ['INVESTIGATING', 'RESOLVED', true],
    ['INVESTIGATING', 'CLOSED', true],
    ['CONTAINED', 'INVESTIGATING', true],
    ['CONTAINED', 'RESOLVED', true],
    ['CONTAINED', 'CLOSED', true],
    ['CONTAINED', 'OPEN', false],
    ['RESOLVED', 'INVESTIGATING', true],
    ['RESOLVED', 'CLOSED', true],
    ['RESOLVED', 'OPEN', false],
    ['RESOLVED', 'CONTAINED', false],
    ['CLOSED', 'INVESTIGATING', true],
    ['CLOSED', 'OPEN', false],
    ['CLOSED', 'RESOLVED', false],
    ['CLOSED', 'CONTAINED', false],
  ] as const)('%s -> %s is legal: %s', (from, to, expected) => {
    expect(isLegalIncidentTransition(from, to)).toBe(expected);
  });
});

describe('createIncident', () => {
  it('creates an incident with the actor as creator and audits it', async () => {
    vi.mocked(incidentRepository.create).mockResolvedValue(makeIncident());
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(
      makeIncidentWithRelations(),
    );

    const result = await createIncident(
      { title: 'Manual incident', description: 'desc', severity: 'MEDIUM' },
      analystActor,
      context,
    );

    expect(incidentRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ createdById: analystActor.id }),
    );
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.INCIDENT_CREATED, resourceId: 'incident-1' }),
    );
    expect(result.id).toBe('incident-1');
  });
});

describe('listIncidents', () => {
  it('passes filters and computed skip/take through to the repository', async () => {
    vi.mocked(incidentRepository.list).mockResolvedValue({ incidents: [], total: 0 });
    await listIncidents({ status: 'OPEN' }, 2, 25);
    expect(incidentRepository.list).toHaveBeenCalledWith({
      filters: { status: 'OPEN' },
      skip: 25,
      take: 25,
    });
  });

  it('computes totalPages correctly', async () => {
    vi.mocked(incidentRepository.list).mockResolvedValue({
      incidents: [makeIncidentWithPeople()],
      total: 101,
    });
    const result = await listIncidents({}, 1, 50);
    expect(result.totalPages).toBe(3);
  });
});

describe('getIncidentById', () => {
  it('returns incident detail including alerts and notes', async () => {
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(
      makeIncidentWithRelations({
        alerts: [
          {
            alert: {
              id: 'alert-1',
              title: 'Alert title',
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
            incidentId: 'incident-1',
            note: 'Investigating now',
            createdAt: new Date(),
            author: { id: 'actor-1', name: 'Analyst', email: 'a@example.com' },
          } as never,
        ],
      }),
    );

    const result = await getIncidentById('incident-1');
    expect(result.alerts).toHaveLength(1);
    expect(result.alerts[0]?.id).toBe('alert-1');
    expect(result.notes).toHaveLength(1);
    expect(result.notes[0]?.content).toBe('Investigating now');
  });

  it('throws NotFoundError when missing', async () => {
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(null);
    await expect(getIncidentById('missing')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('changeIncidentStatus', () => {
  it('applies a legal transition via a conditional update and audits it', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident({ status: 'OPEN' }));
    vi.mocked(incidentRepository.updateStatusConditional).mockResolvedValue(1);
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(
      makeIncidentWithRelations({ status: 'INVESTIGATING' }),
    );

    const result = await changeIncidentStatus('incident-1', 'INVESTIGATING', analystActor, context);

    expect(result.status).toBe('INVESTIGATING');
    expect(incidentRepository.updateStatusConditional).toHaveBeenCalledWith(
      'incident-1',
      'OPEN',
      'INVESTIGATING',
      undefined,
    );
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.INCIDENT_STATUS_CHANGED,
        metadata: { previousStatus: 'OPEN', newStatus: 'INVESTIGATING' },
      }),
    );
  });

  it('rejects an illegal transition', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident({ status: 'OPEN' }));
    await expect(
      changeIncidentStatus('incident-1', 'CONTAINED', analystActor, context),
    ).rejects.toBeInstanceOf(InvalidStateTransitionError);
    expect(incidentRepository.updateStatusConditional).not.toHaveBeenCalled();
  });

  it('rejects CLOSED -> INVESTIGATING for a non-ADMIN analyst', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident({ status: 'CLOSED' }));
    await expect(
      changeIncidentStatus('incident-1', 'INVESTIGATING', analystActor, context),
    ).rejects.toBeInstanceOf(AuthorizationError);
    expect(incidentRepository.updateStatusConditional).not.toHaveBeenCalled();
  });

  it('allows CLOSED -> INVESTIGATING for ADMIN', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident({ status: 'CLOSED' }));
    vi.mocked(incidentRepository.updateStatusConditional).mockResolvedValue(1);
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(
      makeIncidentWithRelations({ status: 'INVESTIGATING' }),
    );

    await expect(
      changeIncidentStatus('incident-1', 'INVESTIGATING', adminActor, context),
    ).resolves.toBeDefined();
  });

  it('throws NotFoundError for a missing incident', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(null);
    await expect(
      changeIncidentStatus('missing', 'INVESTIGATING', analystActor, context),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('throws ConflictError when the conditional update matches zero rows', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident({ status: 'OPEN' }));
    vi.mocked(incidentRepository.updateStatusConditional).mockResolvedValue(0);
    await expect(
      changeIncidentStatus('incident-1', 'INVESTIGATING', analystActor, context),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('stamps resolvedAt when entering RESOLVED', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(
      makeIncident({ status: 'INVESTIGATING' }),
    );
    vi.mocked(incidentRepository.updateStatusConditional).mockResolvedValue(1);
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(
      makeIncidentWithRelations(),
    );
    await changeIncidentStatus('incident-1', 'RESOLVED', analystActor, context);
    const call = vi.mocked(incidentRepository.updateStatusConditional).mock.calls[0];
    expect(call?.[3]).toBeInstanceOf(Date);
  });

  it('clears resolvedAt when leaving RESOLVED', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident({ status: 'RESOLVED' }));
    vi.mocked(incidentRepository.updateStatusConditional).mockResolvedValue(1);
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(
      makeIncidentWithRelations(),
    );
    await changeIncidentStatus('incident-1', 'INVESTIGATING', analystActor, context);
    const call = vi.mocked(incidentRepository.updateStatusConditional).mock.calls[0];
    expect(call?.[3]).toBeNull();
  });

  it('leaves resolvedAt untouched for a transition unrelated to RESOLVED', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident({ status: 'OPEN' }));
    vi.mocked(incidentRepository.updateStatusConditional).mockResolvedValue(1);
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(
      makeIncidentWithRelations(),
    );
    await changeIncidentStatus('incident-1', 'INVESTIGATING', analystActor, context);
    const call = vi.mocked(incidentRepository.updateStatusConditional).mock.calls[0];
    expect(call?.[3]).toBeUndefined();
  });
});

describe('assignIncident', () => {
  it('assigns to an active ANALYST', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident());
    vi.mocked(userRepository.findById).mockResolvedValue(
      makeUser({ role: 'ANALYST', isActive: true }),
    );
    vi.mocked(incidentRepository.updateAssignee).mockResolvedValue(makeIncident());
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(
      makeIncidentWithRelations(),
    );

    await assignIncident('incident-1', 'user-1', analystActor, context);
    expect(incidentRepository.updateAssignee).toHaveBeenCalledWith('incident-1', 'user-1');
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.INCIDENT_ASSIGNED }),
    );
  });

  it('rejects assignment to a VIEWER', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident());
    vi.mocked(userRepository.findById).mockResolvedValue(
      makeUser({ role: 'VIEWER', isActive: true }),
    );
    await expect(
      assignIncident('incident-1', 'user-1', analystActor, context),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(incidentRepository.updateAssignee).not.toHaveBeenCalled();
  });

  it('rejects assignment to a nonexistent user', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident());
    vi.mocked(userRepository.findById).mockResolvedValue(null);
    await expect(
      assignIncident('incident-1', 'ghost', analystActor, context),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects assignment to an inactive user', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident());
    vi.mocked(userRepository.findById).mockResolvedValue(
      makeUser({ role: 'ANALYST', isActive: false }),
    );
    await expect(
      assignIncident('incident-1', 'user-1', analystActor, context),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('unassigns when userId is null, auditing INCIDENT_UNASSIGNED', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(
      makeIncident({ assignedToId: 'old-user' }),
    );
    vi.mocked(incidentRepository.updateAssignee).mockResolvedValue(makeIncident());
    vi.mocked(incidentRepository.findByIdWithRelations).mockResolvedValue(
      makeIncidentWithRelations(),
    );

    await assignIncident('incident-1', null, analystActor, context);
    expect(userRepository.findById).not.toHaveBeenCalled();
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.INCIDENT_UNASSIGNED }),
    );
  });

  it('throws NotFoundError for a missing incident', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(null);
    await expect(assignIncident('missing', 'user-1', analystActor, context)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe('addIncidentNote', () => {
  it('creates a note authored by the authenticated actor and audits it', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(makeIncident());
    vi.mocked(userRepository.findById).mockResolvedValue(
      makeUser({ id: analystActor.id, name: 'Analyst Name', email: 'analyst@example.com' }),
    );
    vi.mocked(incidentNoteRepository.create).mockResolvedValue({
      id: 'note-1',
      incidentId: 'incident-1',
      authorId: analystActor.id,
      note: 'Found something suspicious',
      createdAt: new Date('2026-01-01T00:00:00Z'),
    });

    const result = await addIncidentNote(
      'incident-1',
      'Found something suspicious',
      analystActor,
      context,
    );

    expect(incidentNoteRepository.create).toHaveBeenCalledWith({
      incidentId: 'incident-1',
      authorId: analystActor.id,
      note: 'Found something suspicious',
    });
    expect(result.author).toEqual({
      id: analystActor.id,
      name: 'Analyst Name',
      email: 'analyst@example.com',
    });
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.INCIDENT_NOTE_ADDED, resourceId: 'note-1' }),
    );
  });

  it('throws NotFoundError for a missing incident', async () => {
    vi.mocked(incidentRepository.findById).mockResolvedValue(null);
    await expect(
      addIncidentNote('missing', 'content', analystActor, context),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(incidentNoteRepository.create).not.toHaveBeenCalled();
  });
});
