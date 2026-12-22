import type { Alert, Incident, IncidentAlert, User } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/alert.repository');
vi.mock('../../src/repositories/incident.repository');
vi.mock('../../src/repositories/user.repository');
vi.mock('../../src/services/audit.service');

import { RULE_IDS } from '../../src/detection/ruleIds';
import type { DetectionFinding } from '../../src/detection/types';
import { alertRepository, type AlertWithRelations } from '../../src/repositories/alert.repository';
import { incidentRepository } from '../../src/repositories/incident.repository';
import { userRepository } from '../../src/repositories/user.repository';
import { AuditAction, recordAuditLog } from '../../src/services/audit.service';
import {
  buildAlertTitle,
  buildDedupeKey,
  changeAlertStatus,
  computeTimeBucket,
  createAlertFromFinding,
  getAlertById,
  isLegalAlertTransition,
  listAlerts,
  promoteAlertToIncident,
  assignAlert,
} from '../../src/services/alert.service';
import type { AuthenticatedUser, RequestContext } from '../../src/types/auth';
import {
  ConflictError,
  InvalidStateTransitionError,
  NotFoundError,
  ValidationError,
} from '../../src/utils/errors';

function makeFinding(overrides: Partial<DetectionFinding> = {}): DetectionFinding {
  return {
    ruleId: RULE_IDS.BRUTE_FORCE_LOGIN,
    reason: 'test reason',
    evidence: { ipFailureCount: 20 },
    triggeringEventIds: ['evt-1'],
    subject: { sourceIp: '203.0.113.7' },
    dedupeDimensions: ['ip', '203.0.113.7'],
    ...overrides,
  };
}

function makeAlert(overrides: Partial<Alert> = {}): Alert {
  return {
    id: 'alert-1',
    title: 'Test alert',
    description: 'Test description',
    severity: 'HIGH',
    status: 'OPEN',
    sourceIp: '203.0.113.7',
    ruleId: RULE_IDS.BRUTE_FORCE_LOGIN,
    dedupeKey: 'dedupe-1',
    metadata: {},
    assignedToId: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    resolvedAt: null,
    ...overrides,
  };
}

function makeAlertWithRelations(overrides: Partial<AlertWithRelations> = {}): AlertWithRelations {
  const base = makeAlert(overrides);
  return {
    ...base,
    assignedTo: null,
    events: [
      {
        event: {
          id: 'evt-1',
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
    incidents: [
      {
        incidentId: 'incident-1',
        incident: { id: 'incident-1', title: 'Incident title', status: 'OPEN' },
      },
    ],
    ...overrides,
  } as AlertWithRelations;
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

function makeIncident(overrides: Partial<Incident> = {}): Incident {
  return {
    id: 'incident-1',
    title: 'Test incident',
    description: 'Test description',
    severity: 'HIGH',
    status: 'OPEN',
    assignedToId: null,
    createdById: 'actor-1',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    resolvedAt: null,
    ...overrides,
  };
}

const actor: AuthenticatedUser = { id: 'actor-1', role: 'ANALYST' };
const context: RequestContext = { ipAddress: '203.0.113.99', userAgent: 'vitest' };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('computeTimeBucket', () => {
  it('floors to the start of the bucket window', () => {
    const bucket = computeTimeBucket(new Date('2026-01-01T14:37:22Z'), 60);
    expect(bucket.toISOString()).toBe('2026-01-01T14:00:00.000Z');
  });

  it('two timestamps in the same window floor to the same bucket', () => {
    const a = computeTimeBucket(new Date('2026-01-01T14:02:00Z'), 60);
    const b = computeTimeBucket(new Date('2026-01-01T14:59:59Z'), 60);
    expect(a.getTime()).toBe(b.getTime());
  });

  it('a timestamp just across the boundary falls into the next bucket', () => {
    const a = computeTimeBucket(new Date('2026-01-01T14:59:59.999Z'), 60);
    const b = computeTimeBucket(new Date('2026-01-01T15:00:00.000Z'), 60);
    expect(a.getTime()).not.toBe(b.getTime());
  });

  it('respects a smaller bucket size', () => {
    const bucket = computeTimeBucket(new Date('2026-01-01T14:37:22Z'), 15);
    expect(bucket.toISOString()).toBe('2026-01-01T14:30:00.000Z');
  });
});

describe('buildDedupeKey', () => {
  it('joins ruleId, dimensions, and the bucket ISO string with colons', () => {
    const bucket = new Date('2026-01-01T14:00:00Z');
    expect(buildDedupeKey('BRUTE_FORCE_LOGIN', ['ip', '203.0.113.7'], bucket)).toBe(
      'BRUTE_FORCE_LOGIN:ip:203.0.113.7:2026-01-01T14:00:00.000Z',
    );
  });

  it('two different rule ids produce different keys for the same dimensions/bucket', () => {
    const bucket = new Date('2026-01-01T14:00:00Z');
    const a = buildDedupeKey('RULE_A', ['ip', '1.2.3.4'], bucket);
    const b = buildDedupeKey('RULE_B', ['ip', '1.2.3.4'], bucket);
    expect(a).not.toBe(b);
  });
});

describe('buildAlertTitle', () => {
  it('returns a known, human-readable title for each defined rule', () => {
    expect(buildAlertTitle(RULE_IDS.BRUTE_FORCE_LOGIN)).toBe('Brute-force login attempts detected');
    expect(buildAlertTitle(RULE_IDS.IMPOSSIBLE_TRAVEL)).toBe(
      'Impossible travel between logins detected',
    );
  });

  it('falls back to a generic title for an unrecognized rule id', () => {
    expect(buildAlertTitle('SOME_FUTURE_RULE')).toBe('Detection rule SOME_FUTURE_RULE triggered');
  });
});

describe('createAlertFromFinding', () => {
  it('creates an alert with the classified severity, ruleId, sourceIp, and evidence as metadata', async () => {
    vi.mocked(alertRepository.createWithEvents).mockResolvedValue({ id: 'alert-1' } as never);

    const result = await createAlertFromFinding(makeFinding());

    expect(result).toEqual({ created: true, alertId: 'alert-1' });
    const call = vi.mocked(alertRepository.createWithEvents).mock.calls[0]?.[0];
    expect(call?.severity).toBe('CRITICAL'); // ipFailureCount: 20 -> CRITICAL per severityClassifier
    expect(call?.ruleId).toBe(RULE_IDS.BRUTE_FORCE_LOGIN);
    expect(call?.sourceIp).toBe('203.0.113.7');
    expect(call?.metadata).toEqual({ ipFailureCount: 20 });
  });

  it('passes triggeringEventIds through as the AlertEvent links', async () => {
    vi.mocked(alertRepository.createWithEvents).mockResolvedValue({ id: 'alert-1' } as never);
    await createAlertFromFinding(makeFinding({ triggeringEventIds: ['evt-a', 'evt-b'] }));
    const eventIds = vi.mocked(alertRepository.createWithEvents).mock.calls[0]?.[1];
    expect(eventIds).toEqual(['evt-a', 'evt-b']);
  });

  it('rethrows a non-P2002 error rather than silently swallowing it', async () => {
    vi.mocked(alertRepository.createWithEvents).mockRejectedValue(new Error('db down'));
    await expect(createAlertFromFinding(makeFinding())).rejects.toThrow('db down');
  });

  it('a finding with no sourceIp on its subject results in a null Alert.sourceIp', async () => {
    vi.mocked(alertRepository.createWithEvents).mockResolvedValue({ id: 'alert-1' } as never);
    await createAlertFromFinding(makeFinding({ subject: {} }));
    const call = vi.mocked(alertRepository.createWithEvents).mock.calls[0]?.[0];
    expect(call?.sourceIp).toBeNull();
  });
});

function p2002(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '6.16.3',
  });
}

describe('createAlertFromFinding — dedupe hit (evidence association, Issue 2 remediation)', () => {
  it('on a P2002, looks up the existing alert and attaches the new triggering event(s) to it — does not create a second Alert', async () => {
    vi.mocked(alertRepository.createWithEvents).mockRejectedValue(p2002());
    vi.mocked(alertRepository.findByDedupeKey).mockResolvedValue({
      id: 'existing-alert-1',
      severity: 'CRITICAL',
      ruleId: RULE_IDS.BRUTE_FORCE_LOGIN,
    } as never);
    vi.mocked(alertRepository.attachEvents).mockResolvedValue({ count: 1 });

    const result = await createAlertFromFinding(makeFinding({ triggeringEventIds: ['evt-2'] }));

    expect(result).toEqual({ created: false, alertId: 'existing-alert-1' });
    expect(alertRepository.attachEvents).toHaveBeenCalledWith('existing-alert-1', ['evt-2']);
    // The one attempted (and rejected) createWithEvents call is the only
    // write to the Alert table — never a second successful create.
    expect(vi.mocked(alertRepository.createWithEvents).mock.calls).toHaveLength(1);
  });

  it("preserves the existing alert's severity and ruleId — a colliding finding's own classification is computed then discarded, never persisted", async () => {
    vi.mocked(alertRepository.createWithEvents).mockRejectedValue(p2002());
    vi.mocked(alertRepository.findByDedupeKey).mockResolvedValue({
      id: 'existing-alert-1',
      severity: 'CRITICAL',
      ruleId: RULE_IDS.BRUTE_FORCE_LOGIN,
    } as never);
    vi.mocked(alertRepository.attachEvents).mockResolvedValue({ count: 1 });

    // A low-signal finding that would classify MEDIUM on its own (see
    // severityClassifier.test.ts) — must never downgrade the existing
    // CRITICAL alert.
    await createAlertFromFinding(makeFinding({ evidence: { ipFailureCount: 1 } }));

    // attachEvents only ever writes AlertEvent rows; nothing in this
    // codebase updates Alert.severity/ruleId on an existing row, so their
    // preservation follows from what was (and wasn't) called.
    expect(alertRepository.attachEvents).toHaveBeenCalledWith('existing-alert-1', ['evt-1']);
  });

  it('simulates two concurrent-equivalent dedupe attempts resolving to exactly one Alert, with both triggering events associated', async () => {
    // True concurrency can't be exercised through mocked sequential calls;
    // this simulates the outcome the database's unique constraint
    // guarantees (see createAlertFromFinding's doc comment) — the second
    // of two callers computing the same dedupeKey always observes the
    // first's already-committed row, never a race.
    vi.mocked(alertRepository.createWithEvents).mockResolvedValueOnce({ id: 'alert-1' } as never);
    const first = await createAlertFromFinding(makeFinding({ triggeringEventIds: ['evt-1'] }));

    vi.mocked(alertRepository.createWithEvents).mockRejectedValueOnce(p2002());
    vi.mocked(alertRepository.findByDedupeKey).mockResolvedValue({ id: 'alert-1' } as never);
    vi.mocked(alertRepository.attachEvents).mockResolvedValue({ count: 1 });
    const second = await createAlertFromFinding(makeFinding({ triggeringEventIds: ['evt-2'] }));

    expect(first).toEqual({ created: true, alertId: 'alert-1' });
    expect(second).toEqual({ created: false, alertId: 'alert-1' });
    expect(alertRepository.attachEvents).toHaveBeenCalledWith('alert-1', ['evt-2']);
  });

  it('rethrows the original P2002 if no existing alert can be found by dedupeKey (defensive — nothing in this codebase deletes Alerts)', async () => {
    const err = p2002();
    vi.mocked(alertRepository.createWithEvents).mockRejectedValue(err);
    vi.mocked(alertRepository.findByDedupeKey).mockResolvedValue(null);

    await expect(createAlertFromFinding(makeFinding())).rejects.toBe(err);
    expect(alertRepository.attachEvents).not.toHaveBeenCalled();
  });
});

describe('isLegalAlertTransition (Phase 6 state machine)', () => {
  it.each([
    ['OPEN', 'ACKNOWLEDGED', true],
    ['OPEN', 'RESOLVED', true],
    ['OPEN', 'FALSE_POSITIVE', true],
    ['OPEN', 'OPEN', false],
    ['ACKNOWLEDGED', 'OPEN', true],
    ['ACKNOWLEDGED', 'RESOLVED', true],
    ['ACKNOWLEDGED', 'FALSE_POSITIVE', true],
    ['RESOLVED', 'OPEN', false],
    ['RESOLVED', 'ACKNOWLEDGED', false],
    ['RESOLVED', 'FALSE_POSITIVE', false],
    ['FALSE_POSITIVE', 'OPEN', false],
    ['FALSE_POSITIVE', 'ACKNOWLEDGED', false],
    ['FALSE_POSITIVE', 'RESOLVED', false],
  ] as const)('%s -> %s is legal: %s', (from, to, expected) => {
    expect(isLegalAlertTransition(from, to)).toBe(expected);
  });
});

describe('listAlerts', () => {
  it('passes filters and computed skip/take through to the repository', async () => {
    vi.mocked(alertRepository.list).mockResolvedValue({ alerts: [], total: 0 });
    await listAlerts({ status: 'OPEN' }, 2, 25);
    expect(alertRepository.list).toHaveBeenCalledWith({
      filters: { status: 'OPEN' },
      skip: 25,
      take: 25,
    });
  });

  it('computes totalPages correctly, including a partial last page', async () => {
    vi.mocked(alertRepository.list).mockResolvedValue({
      alerts: [{ ...makeAlert(), assignedTo: null }],
      total: 101,
    });
    const result = await listAlerts({}, 1, 50);
    expect(result.total).toBe(101);
    expect(result.totalPages).toBe(3);
  });

  it('returns an empty result cleanly when there are no matches', async () => {
    vi.mocked(alertRepository.list).mockResolvedValue({ alerts: [], total: 0 });
    const result = await listAlerts({ ruleId: 'NOTHING_MATCHES' }, 1, 50);
    expect(result.alerts).toEqual([]);
    expect(result.totalPages).toBe(0);
  });
});

describe('getAlertById', () => {
  it('returns alert detail including triggering events and the associated incident', async () => {
    vi.mocked(alertRepository.findByIdWithRelations).mockResolvedValue(makeAlertWithRelations());
    const result = await getAlertById('alert-1');
    expect(result.events).toHaveLength(1);
    expect(result.events[0]?.id).toBe('evt-1');
    expect(result.incident).toEqual({ id: 'incident-1', title: 'Incident title', status: 'OPEN' });
  });

  it('returns a null incident when the alert has not been promoted', async () => {
    vi.mocked(alertRepository.findByIdWithRelations).mockResolvedValue(
      makeAlertWithRelations({ incidents: [] }),
    );
    const result = await getAlertById('alert-1');
    expect(result.incident).toBeNull();
  });

  it('throws NotFoundError when missing', async () => {
    vi.mocked(alertRepository.findByIdWithRelations).mockResolvedValue(null);
    await expect(getAlertById('missing')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('changeAlertStatus', () => {
  it('applies a legal transition via a conditional update and audits it', async () => {
    // findById is called twice: once to read the current status, once to
    // re-fetch after a successful update — the two calls return different
    // snapshots, matching what the database would actually reflect.
    vi.mocked(alertRepository.findById)
      .mockResolvedValueOnce(makeAlert({ status: 'OPEN' }))
      .mockResolvedValueOnce(makeAlert({ status: 'ACKNOWLEDGED' }));
    vi.mocked(alertRepository.updateStatusConditional).mockResolvedValue(1);

    const result = await changeAlertStatus('alert-1', 'ACKNOWLEDGED', actor, context);

    expect(result.status).toBe('ACKNOWLEDGED'); // re-fetched value reflects the mocked findById above
    expect(alertRepository.updateStatusConditional).toHaveBeenCalledWith(
      'alert-1',
      'OPEN',
      'ACKNOWLEDGED',
      undefined,
    );
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: actor.id,
        action: AuditAction.ALERT_STATUS_CHANGED,
        resourceType: 'Alert',
        resourceId: 'alert-1',
        metadata: { previousStatus: 'OPEN', newStatus: 'ACKNOWLEDGED' },
      }),
    );
  });

  it('rejects an illegal transition without ever calling the repository update', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'RESOLVED' }));
    await expect(changeAlertStatus('alert-1', 'OPEN', actor, context)).rejects.toBeInstanceOf(
      InvalidStateTransitionError,
    );
    expect(alertRepository.updateStatusConditional).not.toHaveBeenCalled();
    expect(recordAuditLog).not.toHaveBeenCalled();
  });

  it('throws NotFoundError for a missing alert', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(null);
    await expect(
      changeAlertStatus('missing', 'ACKNOWLEDGED', actor, context),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('throws ConflictError when the conditional update matches zero rows — a concurrent change is never silently overwritten', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'OPEN' }));
    vi.mocked(alertRepository.updateStatusConditional).mockResolvedValue(0);
    await expect(
      changeAlertStatus('alert-1', 'ACKNOWLEDGED', actor, context),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(recordAuditLog).not.toHaveBeenCalled();
  });

  it('stamps resolvedAt only when transitioning to RESOLVED', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'OPEN' }));
    vi.mocked(alertRepository.updateStatusConditional).mockResolvedValue(1);
    await changeAlertStatus('alert-1', 'RESOLVED', actor, context);
    const call = vi.mocked(alertRepository.updateStatusConditional).mock.calls[0];
    expect(call?.[3]).toBeInstanceOf(Date);
  });

  it('leaves resolvedAt untouched for a non-RESOLVED transition', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'OPEN' }));
    vi.mocked(alertRepository.updateStatusConditional).mockResolvedValue(1);
    await changeAlertStatus('alert-1', 'FALSE_POSITIVE', actor, context);
    const call = vi.mocked(alertRepository.updateStatusConditional).mock.calls[0];
    expect(call?.[3]).toBeUndefined();
  });
});

describe('assignAlert', () => {
  it('assigns to an active ANALYST', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert());
    vi.mocked(userRepository.findById).mockResolvedValue(
      makeUser({ role: 'ANALYST', isActive: true }),
    );
    vi.mocked(alertRepository.updateAssignee).mockResolvedValue(
      makeAlert({ assignedToId: 'user-1' }),
    );

    await assignAlert('alert-1', 'user-1', actor, context);
    expect(alertRepository.updateAssignee).toHaveBeenCalledWith('alert-1', 'user-1');
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.ALERT_ASSIGNED }),
    );
  });

  it('assigns to an active ADMIN', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert());
    vi.mocked(userRepository.findById).mockResolvedValue(
      makeUser({ role: 'ADMIN', isActive: true }),
    );
    vi.mocked(alertRepository.updateAssignee).mockResolvedValue(
      makeAlert({ assignedToId: 'user-1' }),
    );

    await expect(assignAlert('alert-1', 'user-1', actor, context)).resolves.toBeDefined();
    expect(alertRepository.updateAssignee).toHaveBeenCalledWith('alert-1', 'user-1');
  });

  it('rejects assignment to a VIEWER', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert());
    vi.mocked(userRepository.findById).mockResolvedValue(
      makeUser({ role: 'VIEWER', isActive: true }),
    );
    await expect(assignAlert('alert-1', 'user-1', actor, context)).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(alertRepository.updateAssignee).not.toHaveBeenCalled();
  });

  it('rejects assignment to a nonexistent user', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert());
    vi.mocked(userRepository.findById).mockResolvedValue(null);
    await expect(assignAlert('alert-1', 'ghost-user', actor, context)).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(alertRepository.updateAssignee).not.toHaveBeenCalled();
  });

  it('rejects assignment to an inactive user', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert());
    vi.mocked(userRepository.findById).mockResolvedValue(
      makeUser({ role: 'ANALYST', isActive: false }),
    );
    await expect(assignAlert('alert-1', 'user-1', actor, context)).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(alertRepository.updateAssignee).not.toHaveBeenCalled();
  });

  it('unassigns when userId is null, without looking up any user, auditing ALERT_UNASSIGNED', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ assignedToId: 'old-user' }));
    vi.mocked(alertRepository.updateAssignee).mockResolvedValue(makeAlert({ assignedToId: null }));

    await assignAlert('alert-1', null, actor, context);

    expect(alertRepository.updateAssignee).toHaveBeenCalledWith('alert-1', null);
    expect(userRepository.findById).not.toHaveBeenCalled();
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.ALERT_UNASSIGNED,
        metadata: { previousAssigneeId: 'old-user', newAssigneeId: null },
      }),
    );
  });

  it('throws NotFoundError for a missing alert', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(null);
    await expect(assignAlert('missing', 'user-1', actor, context)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe('promoteAlertToIncident', () => {
  it('creates a new incident for an OPEN alert and auto-acknowledges it', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'OPEN' }));
    vi.mocked(incidentRepository.findByAlertId).mockResolvedValue(null);
    vi.mocked(incidentRepository.createWithAlert).mockResolvedValue(makeIncident());
    vi.mocked(alertRepository.updateStatusConditional).mockResolvedValue(1);

    const result = await promoteAlertToIncident('alert-1', actor, context);

    expect(result).toEqual({ incidentId: 'incident-1', incidentCreated: true });
    expect(incidentRepository.createWithAlert).toHaveBeenCalledWith(
      expect.objectContaining({ createdById: actor.id, title: 'Test alert' }),
      'alert-1',
    );
    expect(alertRepository.updateStatusConditional).toHaveBeenCalledWith(
      'alert-1',
      'OPEN',
      'ACKNOWLEDGED',
    );
  });

  it('does not touch alert status when the alert is already ACKNOWLEDGED', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'ACKNOWLEDGED' }));
    vi.mocked(incidentRepository.findByAlertId).mockResolvedValue(null);
    vi.mocked(incidentRepository.createWithAlert).mockResolvedValue(makeIncident());

    await promoteAlertToIncident('alert-1', actor, context);
    expect(alertRepository.updateStatusConditional).not.toHaveBeenCalled();
  });

  it('rejects promotion of a RESOLVED alert', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'RESOLVED' }));
    await expect(promoteAlertToIncident('alert-1', actor, context)).rejects.toBeInstanceOf(
      InvalidStateTransitionError,
    );
    expect(incidentRepository.findByAlertId).not.toHaveBeenCalled();
  });

  it('rejects promotion of a FALSE_POSITIVE alert', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'FALSE_POSITIVE' }));
    await expect(promoteAlertToIncident('alert-1', actor, context)).rejects.toBeInstanceOf(
      InvalidStateTransitionError,
    );
  });

  it('returns the existing incident on a duplicate promotion without creating a new one (idempotent)', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'ACKNOWLEDGED' }));
    vi.mocked(incidentRepository.findByAlertId).mockResolvedValue({
      incidentId: 'incident-1',
      alertId: 'alert-1',
      incident: makeIncident(),
    } as IncidentAlert & { incident: Incident });

    const result = await promoteAlertToIncident('alert-1', actor, context);

    expect(result).toEqual({ incidentId: 'incident-1', incidentCreated: false });
    expect(incidentRepository.createWithAlert).not.toHaveBeenCalled();
  });

  it("handles a concurrent promotion race via P2002, returning the winner's incident (simulated — real concurrency needs a live database, see docs/architecture.md)", async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'OPEN' }));
    vi.mocked(incidentRepository.findByAlertId)
      .mockResolvedValueOnce(null) // initial idempotency check: not yet promoted
      .mockResolvedValueOnce({
        incidentId: 'winner-incident',
        alertId: 'alert-1',
        incident: makeIncident({ id: 'winner-incident' }),
      } as IncidentAlert & { incident: Incident }); // after P2002: the concurrent winner's row
    vi.mocked(incidentRepository.createWithAlert).mockRejectedValue(p2002());
    vi.mocked(alertRepository.updateStatusConditional).mockResolvedValue(1);

    const result = await promoteAlertToIncident('alert-1', actor, context);

    expect(result).toEqual({ incidentId: 'winner-incident', incidentCreated: false });
  });

  it('rethrows a P2002 if no winning incident can be found (defensive)', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'OPEN' }));
    vi.mocked(incidentRepository.findByAlertId)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    const err = p2002();
    vi.mocked(incidentRepository.createWithAlert).mockRejectedValue(err);

    await expect(promoteAlertToIncident('alert-1', actor, context)).rejects.toBe(err);
  });

  it('audits both INCIDENT_CREATED and ALERT_PROMOTED_TO_INCIDENT for a new promotion', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'ACKNOWLEDGED' }));
    vi.mocked(incidentRepository.findByAlertId).mockResolvedValue(null);
    vi.mocked(incidentRepository.createWithAlert).mockResolvedValue(makeIncident());

    await promoteAlertToIncident('alert-1', actor, context);

    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.INCIDENT_CREATED, resourceId: 'incident-1' }),
    );
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.ALERT_PROMOTED_TO_INCIDENT,
        resourceType: 'Alert',
        resourceId: 'alert-1',
        metadata: { incidentId: 'incident-1' },
      }),
    );
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.INCIDENT_ALERT_ATTACHED,
        resourceType: 'Incident',
        resourceId: 'incident-1',
        metadata: { alertId: 'alert-1' },
      }),
    );
  });

  it('audits only ALERT_PROMOTED_TO_INCIDENT (not INCIDENT_CREATED) when reusing an existing incident', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(makeAlert({ status: 'ACKNOWLEDGED' }));
    vi.mocked(incidentRepository.findByAlertId).mockResolvedValue({
      incidentId: 'incident-1',
      alertId: 'alert-1',
      incident: makeIncident(),
    } as IncidentAlert & { incident: Incident });

    await promoteAlertToIncident('alert-1', actor, context);

    expect(recordAuditLog).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.INCIDENT_CREATED }),
    );
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.ALERT_PROMOTED_TO_INCIDENT }),
    );
  });

  it('throws NotFoundError for a missing alert', async () => {
    vi.mocked(alertRepository.findById).mockResolvedValue(null);
    await expect(promoteAlertToIncident('missing', actor, context)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});
