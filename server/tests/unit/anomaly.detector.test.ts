import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/securityEvent.repository');

import { anomalyDetector } from '../../src/detection/detectors/anomaly.detector';
import { securityEventRepository } from '../../src/repositories/securityEvent.repository';
import type { SafeSecurityEvent } from '../../src/services/securityEvent.service';

function makeEvent(overrides: Partial<SafeSecurityEvent> = {}): SafeSecurityEvent {
  return {
    id: 'evt-current',
    type: 'LOGIN_SUCCESS',
    severity: 'LOW',
    sourceReportedSeverity: null,
    sourceIp: '203.0.113.7',
    userId: 'user-1',
    metadata: {},
    userAgent: null,
    geoCountry: null,
    geoCity: null,
    createdAt: new Date('2026-01-02T00:00:00Z'),
    ...overrides,
  };
}

function ts(iso: string): Date {
  return new Date(iso);
}

function repeatTimestamps(iso: string, count: number): Date[] {
  return Array.from({ length: count }, () => ts(iso));
}

// A 7-hour baseline (mean 5, stddev ~0.756) shared by the below/above
// threshold tests below.
const NATURAL_BASELINE_HOURS = [
  '2026-01-01T00:00:00Z',
  '2026-01-01T01:00:00Z',
  '2026-01-01T02:00:00Z',
  '2026-01-01T03:00:00Z',
  '2026-01-01T04:00:00Z',
  '2026-01-01T05:00:00Z',
  '2026-01-01T06:00:00Z',
];
const NATURAL_BASELINE_COUNTS = [4, 5, 6, 4, 5, 6, 5];

function naturalBaselineTimestamps(): Date[] {
  return NATURAL_BASELINE_HOURS.flatMap((iso, i) =>
    repeatTimestamps(iso, NATURAL_BASELINE_COUNTS[i] ?? 0),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('AnomalyDetector', () => {
  it('returns insufficient_data when fewer than the minimum sample buckets (default 6) exist', async () => {
    vi.mocked(securityEventRepository.findCreatedAtsSince).mockResolvedValue([
      ts('2026-01-01T20:00:00Z'),
      ts('2026-01-01T21:00:00Z'),
    ]);
    const outcome = await anomalyDetector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('insufficient_data');
  });

  it('proceeds past insufficient_data once exactly the minimum sample count exists', async () => {
    const priorHours = ['00', '01', '02', '03', '04', '05'].map((h) => `2026-01-01T${h}:00:00Z`);
    const priorTimestamps = priorHours.flatMap((iso) => repeatTimestamps(iso, 4));
    vi.mocked(securityEventRepository.findCreatedAtsSince).mockResolvedValue([
      ...priorTimestamps,
      ...repeatTimestamps('2026-01-02T00:00:00Z', 4), // matches baseline exactly -> zero variance
    ]);
    const outcome = await anomalyDetector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('no_finding'); // reached the variance check, not insufficient_data
  });

  it('returns no_finding when the baseline has zero variance, regardless of the current count', async () => {
    const priorTimestamps = ['00', '01', '02', '03', '04', '05']
      .map((h) => `2026-01-01T${h}:00:00Z`)
      .flatMap((iso) => repeatTimestamps(iso, 4)); // constant count of 4/hour
    vi.mocked(securityEventRepository.findCreatedAtsSince).mockResolvedValue([
      ...priorTimestamps,
      ...repeatTimestamps('2026-01-02T00:00:00Z', 50), // wildly higher, but baseline has no variance
    ]);
    const outcome = await anomalyDetector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('no_finding');
  });

  it('returns no_finding when the current count is elevated but within the z-score threshold', async () => {
    vi.mocked(securityEventRepository.findCreatedAtsSince).mockResolvedValue([
      ...naturalBaselineTimestamps(),
      ...repeatTimestamps('2026-01-02T00:00:00Z', 6), // mean=5, stddev~0.76 -> z~1.3
    ]);
    const outcome = await anomalyDetector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('no_finding');
  });

  it('fires when the current count is a strong statistical outlier (z-score >= 3), and excludes the current hour from the baseline sample count', async () => {
    vi.mocked(securityEventRepository.findCreatedAtsSince).mockResolvedValue([
      ...naturalBaselineTimestamps(),
      ...repeatTimestamps('2026-01-02T00:00:00Z', 40), // huge spike
    ]);
    const outcome = await anomalyDetector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('finding');
    if (outcome.status === 'finding') {
      expect(outcome.finding.evidence.currentCount).toBe(40);
      expect(outcome.finding.evidence.zScore as number).toBeGreaterThanOrEqual(3);
      // 7 prior hourly buckets were supplied — if the current (still
      // accumulating) hour had been miscounted into the baseline, this
      // would read 8 instead.
      expect(outcome.finding.evidence.sampleCount).toBe(7);
    }
  });

  it('uses the user dimension when the event has a userId', async () => {
    vi.mocked(securityEventRepository.findCreatedAtsSince).mockResolvedValue([]);
    await anomalyDetector.evaluate({
      event: makeEvent({ userId: 'user-1', sourceIp: '203.0.113.7' }),
    });
    expect(securityEventRepository.findCreatedAtsSince).toHaveBeenCalledWith(
      'LOGIN_SUCCESS',
      { userId: 'user-1' },
      expect.any(Date),
      expect.any(Number),
    );
  });

  it('uses the IP dimension when the event has no userId', async () => {
    vi.mocked(securityEventRepository.findCreatedAtsSince).mockResolvedValue([]);
    await anomalyDetector.evaluate({ event: makeEvent({ userId: null, sourceIp: '203.0.113.7' }) });
    expect(securityEventRepository.findCreatedAtsSince).toHaveBeenCalledWith(
      'LOGIN_SUCCESS',
      { sourceIp: '203.0.113.7' },
      expect.any(Date),
      expect.any(Number),
    );
  });
});
