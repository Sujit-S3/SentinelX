import type { DetectionDispatch, SecurityEvent, User } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/securityEvent.repository');
vi.mock('../../src/repositories/user.repository');
// recordSecurityEvent/createEvent attempt an immediate, best-effort
// detection dispatch (Phase 5, reliability-remediated) after a successful
// write — mocked here so this stays a true unit test rather than reaching
// for a real BullMQ Queue/ioredis connection toward an unavailable Redis
// (see dispatchImmediately's own coverage in tests/unit/detectionDispatcher
// .test.ts).
vi.mock('../../src/jobs/detectionDispatcher');

import { dispatchImmediately } from '../../src/jobs/detectionDispatcher';
import { securityEventRepository } from '../../src/repositories/securityEvent.repository';
import type { SecurityEventWithDispatch } from '../../src/repositories/securityEvent.repository';
import { userRepository } from '../../src/repositories/user.repository';
import {
  createEvent,
  getEventById,
  listEvents,
  recordSecurityEvent,
} from '../../src/services/securityEvent.service';
import { NotFoundError, ValidationError } from '../../src/utils/errors';

function makeDispatch(overrides: Partial<DetectionDispatch> = {}): DetectionDispatch {
  return {
    id: 'dispatch-1',
    eventId: 'event-1',
    status: 'PENDING',
    attempts: 0,
    availableAt: new Date(),
    processedAt: null,
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeEvent(overrides: Partial<SecurityEvent> = {}): SecurityEventWithDispatch {
  const id = overrides.id ?? 'event-1';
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
    createdAt: new Date(),
    ...overrides,
    detectionDispatch: makeDispatch({ eventId: id }),
  };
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

beforeEach(() => {
  vi.clearAllMocks();
});

describe('createEvent (severity trust boundary)', () => {
  it('always creates with authoritative severity LOW, regardless of role or intent', async () => {
    vi.mocked(securityEventRepository.create).mockResolvedValue(makeEvent());

    await createEvent({ type: 'SUSPICIOUS_IP', sourceIp: '203.0.113.7' });

    expect(securityEventRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ severity: 'LOW' }),
    );
  });

  it('CreateEventInput has no severity field at all — only sourceReportedSeverity', async () => {
    vi.mocked(securityEventRepository.create).mockResolvedValue(makeEvent());

    // @ts-expect-error -- severity must not be an accepted field on the
    // API-ingestion input type; only sourceReportedSeverity is.
    await createEvent({ type: 'SUSPICIOUS_IP', sourceIp: '203.0.113.7', severity: 'CRITICAL' });

    // Even if a caller ignored the type error and forced this through at
    // runtime, the service must still never forward it as `severity`.
    expect(securityEventRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ severity: 'LOW' }),
    );
  });

  it('stores a supplied sourceReportedSeverity as the provisional field, never as authoritative severity', async () => {
    vi.mocked(securityEventRepository.create).mockResolvedValue(
      makeEvent({ severity: 'LOW', sourceReportedSeverity: 'CRITICAL' }),
    );

    const result = await createEvent({
      type: 'SUSPICIOUS_IP',
      sourceReportedSeverity: 'CRITICAL',
      sourceIp: '203.0.113.7',
    });

    expect(securityEventRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ severity: 'LOW', sourceReportedSeverity: 'CRITICAL' }),
    );
    expect(result.severity).toBe('LOW');
    expect(result.sourceReportedSeverity).toBe('CRITICAL');
    expect(result.severity).not.toBe(result.sourceReportedSeverity);
  });

  it('defaults sourceReportedSeverity to null when the caller supplies none', async () => {
    vi.mocked(securityEventRepository.create).mockResolvedValue(makeEvent());
    await createEvent({ type: 'SUSPICIOUS_IP', sourceIp: '203.0.113.7' });
    expect(securityEventRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ sourceReportedSeverity: null }),
    );
  });

  it('does not look up a user when userId is omitted', async () => {
    vi.mocked(securityEventRepository.create).mockResolvedValue(makeEvent());
    await createEvent({ type: 'SUSPICIOUS_IP', sourceIp: '203.0.113.7' });
    expect(userRepository.findById).not.toHaveBeenCalled();
  });

  it('verifies a supplied userId references a real user before creating', async () => {
    vi.mocked(userRepository.findById).mockResolvedValue(makeUser());
    vi.mocked(securityEventRepository.create).mockResolvedValue(makeEvent({ userId: 'user-1' }));

    const result = await createEvent({
      type: 'SUSPICIOUS_IP',
      sourceIp: '203.0.113.7',
      userId: 'user-1',
    });

    expect(userRepository.findById).toHaveBeenCalledWith('user-1');
    expect(result.userId).toBe('user-1');
  });

  it('rejects a well-formed but nonexistent userId with a ValidationError, without creating anything', async () => {
    vi.mocked(userRepository.findById).mockResolvedValue(null);

    await expect(
      createEvent({
        type: 'SUSPICIOUS_IP',
        sourceIp: '203.0.113.7',
        userId: '99999999-9999-4999-8999-999999999999',
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(securityEventRepository.create).not.toHaveBeenCalled();
  });
});

describe('listEvents', () => {
  it('passes filters and computed skip/take through to the repository', async () => {
    vi.mocked(securityEventRepository.list).mockResolvedValue({ events: [], total: 0 });

    await listEvents({ type: 'LOGIN_FAILURE' }, 3, 20);

    expect(securityEventRepository.list).toHaveBeenCalledWith({
      filters: { type: 'LOGIN_FAILURE' },
      skip: 40, // (page 3 - 1) * limit 20
      take: 20,
    });
  });

  it('computes totalPages correctly, including a partial last page', async () => {
    vi.mocked(securityEventRepository.list).mockResolvedValue({
      events: [makeEvent()],
      total: 101,
    });

    const result = await listEvents({}, 1, 50);
    expect(result.total).toBe(101);
    expect(result.totalPages).toBe(3); // ceil(101/50)
  });

  it('returns an empty result cleanly when there are no matches', async () => {
    vi.mocked(securityEventRepository.list).mockResolvedValue({ events: [], total: 0 });
    const result = await listEvents({ sourceIp: '198.51.100.1' }, 1, 50);
    expect(result.events).toEqual([]);
    expect(result.total).toBe(0);
    expect(result.totalPages).toBe(0);
  });

  it('filters by the authoritative severity field only — the repository call never mentions sourceReportedSeverity', async () => {
    vi.mocked(securityEventRepository.list).mockResolvedValue({ events: [], total: 0 });
    await listEvents({ severity: 'CRITICAL' }, 1, 50);
    const call = vi.mocked(securityEventRepository.list).mock.calls[0]?.[0];
    expect(call?.filters).toEqual({ severity: 'CRITICAL' });
    expect(call?.filters).not.toHaveProperty('sourceReportedSeverity');
  });
});

describe('getEventById', () => {
  it('returns the event when found, including both severity fields', async () => {
    vi.mocked(securityEventRepository.findById).mockResolvedValue(
      makeEvent({ id: 'abc', severity: 'LOW', sourceReportedSeverity: 'HIGH' }),
    );
    const result = await getEventById('abc');
    expect(result.id).toBe('abc');
    expect(result.severity).toBe('LOW');
    expect(result.sourceReportedSeverity).toBe('HIGH');
  });

  it('throws NotFoundError when missing', async () => {
    vi.mocked(securityEventRepository.findById).mockResolvedValue(null);
    await expect(getEventById('missing')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('recordSecurityEvent (trusted internal writer — unchanged by the severity remediation)', () => {
  it('defaults severity to LOW when not provided (unchanged Phase 3 behavior)', async () => {
    vi.mocked(securityEventRepository.create).mockResolvedValue(makeEvent());
    await recordSecurityEvent({ type: 'LOGIN_SUCCESS', sourceIp: '203.0.113.7', userId: 'user-1' });
    expect(securityEventRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ severity: 'LOW' }),
    );
  });

  it('passes through an explicit severity (e.g. HIGH for MULTIPLE_FAILED_LOGINS) — this is the trusted path', async () => {
    vi.mocked(securityEventRepository.create).mockResolvedValue(makeEvent({ severity: 'HIGH' }));
    await recordSecurityEvent({
      type: 'MULTIPLE_FAILED_LOGINS',
      severity: 'HIGH',
      sourceIp: '203.0.113.7',
      userId: 'user-1',
    });
    expect(securityEventRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ severity: 'HIGH' }),
    );
  });

  it('never throws even if the repository fails (best-effort)', async () => {
    vi.mocked(securityEventRepository.create).mockRejectedValue(new Error('db down'));
    await expect(
      recordSecurityEvent({ type: 'LOGIN_FAILURE', sourceIp: '203.0.113.7', userId: null }),
    ).resolves.toBeUndefined();
  });
});

describe('detection dispatch hook (Phase 5, reliability-remediated)', () => {
  it('recordSecurityEvent attempts an immediate dispatch with the new DetectionDispatch row after a successful write', async () => {
    const event = makeEvent({ id: 'evt-1' });
    vi.mocked(securityEventRepository.create).mockResolvedValue(event);
    await recordSecurityEvent({ type: 'LOGIN_SUCCESS', sourceIp: '203.0.113.7', userId: 'user-1' });
    expect(dispatchImmediately).toHaveBeenCalledWith(event.detectionDispatch);
  });

  it('recordSecurityEvent does not attempt dispatch when the write itself fails (the transaction guarantees no orphaned dispatch either)', async () => {
    vi.mocked(securityEventRepository.create).mockRejectedValue(new Error('db down'));
    await recordSecurityEvent({ type: 'LOGIN_FAILURE', sourceIp: '203.0.113.7', userId: null });
    expect(dispatchImmediately).not.toHaveBeenCalled();
  });

  it('createEvent attempts an immediate dispatch with the new DetectionDispatch row after a successful write', async () => {
    const event = makeEvent({ id: 'evt-2' });
    vi.mocked(securityEventRepository.create).mockResolvedValue(event);
    await createEvent({ type: 'SUSPICIOUS_IP', sourceIp: '203.0.113.7' });
    expect(dispatchImmediately).toHaveBeenCalledWith(event.detectionDispatch);
  });

  it('createEvent does not attempt dispatch when the write itself fails', async () => {
    vi.mocked(securityEventRepository.create).mockRejectedValue(new Error('db down'));
    await expect(createEvent({ type: 'SUSPICIOUS_IP', sourceIp: '203.0.113.7' })).rejects.toThrow(
      'db down',
    );
    expect(dispatchImmediately).not.toHaveBeenCalled();
  });
});
