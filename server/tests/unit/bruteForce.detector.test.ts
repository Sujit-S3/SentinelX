import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/securityEvent.repository');

import { bruteForceLoginDetector } from '../../src/detection/detectors/bruteForce.detector';
import { securityEventRepository } from '../../src/repositories/securityEvent.repository';
import type { SafeSecurityEvent } from '../../src/services/securityEvent.service';

function makeEvent(overrides: Partial<SafeSecurityEvent> = {}): SafeSecurityEvent {
  return {
    id: 'evt-1',
    type: 'LOGIN_FAILURE',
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

beforeEach(() => {
  vi.clearAllMocks();
});

describe('BruteForceLoginDetector', () => {
  it('declares interest only in LOGIN_FAILURE', () => {
    expect(bruteForceLoginDetector.interestedEventTypes).toEqual(['LOGIN_FAILURE']);
  });

  it('returns no_finding when both counts are below their thresholds', async () => {
    vi.mocked(securityEventRepository.countSince).mockResolvedValue(3);
    const outcome = await bruteForceLoginDetector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('no_finding');
  });

  it('fires when the IP threshold (default 10) is crossed', async () => {
    vi.mocked(securityEventRepository.countSince).mockImplementation(async (_type, dimension) =>
      dimension.sourceIp ? 10 : 0,
    );
    const outcome = await bruteForceLoginDetector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('finding');
    if (outcome.status === 'finding') {
      expect(outcome.finding.dedupeDimensions).toEqual(['ip', '203.0.113.7']);
      expect(outcome.finding.evidence.ipFailureCount).toBe(10);
    }
  });

  it('fires when the account threshold (default 5) is crossed, using the account dedup dimension', async () => {
    vi.mocked(securityEventRepository.countSince).mockImplementation(async (_type, dimension) =>
      dimension.userId ? 5 : 2,
    );
    const outcome = await bruteForceLoginDetector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('finding');
    if (outcome.status === 'finding') {
      expect(outcome.finding.dedupeDimensions).toEqual(['account', 'user-1']);
    }
  });

  it('prioritizes the IP dimension for dedup when both thresholds cross', async () => {
    vi.mocked(securityEventRepository.countSince).mockResolvedValue(50);
    const outcome = await bruteForceLoginDetector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('finding');
    if (outcome.status === 'finding') {
      expect(outcome.finding.dedupeDimensions[0]).toBe('ip');
      expect(outcome.finding.evidence.triggeredBy).toEqual(['ip', 'account']);
    }
  });

  it('skips the account-dimension query entirely when the event has no userId', async () => {
    vi.mocked(securityEventRepository.countSince).mockResolvedValue(3);
    await bruteForceLoginDetector.evaluate({ event: makeEvent({ userId: null }) });
    expect(securityEventRepository.countSince).toHaveBeenCalledTimes(1);
  });

  it('includes the triggering event id as the only triggering evidence', async () => {
    vi.mocked(securityEventRepository.countSince).mockResolvedValue(20);
    const outcome = await bruteForceLoginDetector.evaluate({ event: makeEvent({ id: 'evt-99' }) });
    if (outcome.status === 'finding') {
      expect(outcome.finding.triggeringEventIds).toEqual(['evt-99']);
    }
  });
});
