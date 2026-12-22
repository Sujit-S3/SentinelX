import type { SecurityEvent } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/securityEvent.repository');

import { suspiciousLoginDetector } from '../../src/detection/detectors/suspiciousLogin.detector';
import { securityEventRepository } from '../../src/repositories/securityEvent.repository';
import type { SafeSecurityEvent } from '../../src/services/securityEvent.service';

function makeEvent(overrides: Partial<SafeSecurityEvent> = {}): SafeSecurityEvent {
  return {
    id: 'evt-1',
    type: 'LOGIN_SUCCESS',
    severity: 'LOW',
    sourceReportedSeverity: null,
    sourceIp: '203.0.113.7',
    userId: 'user-1',
    metadata: {},
    userAgent: null,
    geoCountry: null,
    geoCity: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

function makePriorEvent(overrides: Partial<SecurityEvent> = {}): SecurityEvent {
  return {
    id: 'prior-1',
    type: 'LOGIN_SUCCESS',
    severity: 'LOW',
    sourceReportedSeverity: null,
    sourceIp: '203.0.113.7',
    userId: 'user-1',
    metadata: {},
    userAgent: null,
    geoCountry: null,
    geoCity: null,
    createdAt: new Date('2025-12-01T00:00:00Z'),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('SuspiciousLoginDetector', () => {
  it('returns not_applicable when the event has no userId', async () => {
    const outcome = await suspiciousLoginDetector.evaluate({ event: makeEvent({ userId: null }) });
    expect(outcome.status).toBe('not_applicable');
  });

  it("suppresses the new-IP signal on a user's very first successful login", async () => {
    vi.mocked(securityEventRepository.countSince).mockResolvedValue(0);
    vi.mocked(securityEventRepository.findMostRecentByTypeAndUser).mockResolvedValue(null);
    const outcome = await suspiciousLoginDetector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('no_finding');
    expect(securityEventRepository.findDistinctSourceIpsSince).not.toHaveBeenCalled();
  });

  it('returns no_finding when there are no prior failures and the IP is known', async () => {
    vi.mocked(securityEventRepository.countSince).mockResolvedValue(0);
    vi.mocked(securityEventRepository.findMostRecentByTypeAndUser).mockResolvedValue(
      makePriorEvent(),
    );
    vi.mocked(securityEventRepository.findDistinctSourceIpsSince).mockResolvedValue([
      '203.0.113.7',
    ]);
    const outcome = await suspiciousLoginDetector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('no_finding');
  });

  it('fires when prior failures cross the threshold (default 3)', async () => {
    vi.mocked(securityEventRepository.countSince).mockResolvedValue(3);
    vi.mocked(securityEventRepository.findMostRecentByTypeAndUser).mockResolvedValue(
      makePriorEvent(),
    );
    vi.mocked(securityEventRepository.findDistinctSourceIpsSince).mockResolvedValue([
      '203.0.113.7',
    ]);
    const outcome = await suspiciousLoginDetector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('finding');
    if (outcome.status === 'finding') {
      expect(outcome.finding.evidence.priorFailureCount).toBe(3);
      expect(outcome.finding.evidence.isNewSourceIp).toBe(false);
    }
  });

  it('fires when the login comes from a source IP never seen for this user', async () => {
    vi.mocked(securityEventRepository.countSince).mockResolvedValue(0);
    vi.mocked(securityEventRepository.findMostRecentByTypeAndUser).mockResolvedValue(
      makePriorEvent(),
    );
    vi.mocked(securityEventRepository.findDistinctSourceIpsSince).mockResolvedValue([
      '198.51.100.1',
    ]);
    const outcome = await suspiciousLoginDetector.evaluate({
      event: makeEvent({ sourceIp: '203.0.113.7' }),
    });
    expect(outcome.status).toBe('finding');
    if (outcome.status === 'finding') {
      expect(outcome.finding.evidence.isNewSourceIp).toBe(true);
    }
  });

  it('combines both signals into one finding, mentioning both, when both are present', async () => {
    vi.mocked(securityEventRepository.countSince).mockResolvedValue(5);
    vi.mocked(securityEventRepository.findMostRecentByTypeAndUser).mockResolvedValue(
      makePriorEvent(),
    );
    vi.mocked(securityEventRepository.findDistinctSourceIpsSince).mockResolvedValue([
      '198.51.100.1',
    ]);
    const outcome = await suspiciousLoginDetector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('finding');
    if (outcome.status === 'finding') {
      expect(outcome.finding.reason).toContain('failed login');
      expect(outcome.finding.reason).toContain('source IP');
    }
  });

  it('dedupes by user, not by IP', async () => {
    vi.mocked(securityEventRepository.countSince).mockResolvedValue(5);
    vi.mocked(securityEventRepository.findMostRecentByTypeAndUser).mockResolvedValue(
      makePriorEvent(),
    );
    vi.mocked(securityEventRepository.findDistinctSourceIpsSince).mockResolvedValue([]);
    const outcome = await suspiciousLoginDetector.evaluate({
      event: makeEvent({ userId: 'user-42' }),
    });
    if (outcome.status === 'finding') {
      expect(outcome.finding.dedupeDimensions).toEqual(['user', 'user-42']);
    }
  });
});
