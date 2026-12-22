import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/dashboard.repository');

import { dashboardRepository } from '../../src/repositories/dashboard.repository';
import {
  computeBucketCount,
  generateBucketBoundaries,
  getSeverityDistribution,
  getSummary,
  getTimeline,
  getTopSources,
  getTrends,
  resolveDateRange,
  resolveInterval,
  SUSPICIOUS_EVENT_TYPES,
} from '../../src/services/dashboard.service';
import { ValidationError } from '../../src/utils/errors';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('resolveDateRange', () => {
  it('defaults to the last 24 hours when neither bound is given', () => {
    const before = Date.now();
    const range = resolveDateRange({});
    const after = Date.now();
    expect(range.end.getTime()).toBeGreaterThanOrEqual(before);
    expect(range.end.getTime()).toBeLessThanOrEqual(after);
    expect(range.end.getTime() - range.start.getTime()).toBe(24 * 60 * 60 * 1000);
  });

  it('defaults endDate to now when only startDate is given', () => {
    const start = new Date(Date.now() - 60_000);
    const range = resolveDateRange({ startDate: start });
    expect(range.start).toBe(start);
    expect(range.end.getTime()).toBeGreaterThanOrEqual(start.getTime());
  });

  it('defaults startDate to 24h before endDate when only endDate is given', () => {
    const end = new Date('2026-01-15T12:00:00.000Z');
    const range = resolveDateRange({ endDate: end });
    expect(range.end).toBe(end);
    expect(range.start).toEqual(new Date('2026-01-14T12:00:00.000Z'));
  });

  it('uses both bounds exactly as given when both are supplied', () => {
    const startDate = new Date('2026-01-01T00:00:00.000Z');
    const endDate = new Date('2026-01-02T00:00:00.000Z');
    const range = resolveDateRange({ startDate, endDate });
    expect(range).toEqual({ start: startDate, end: endDate });
  });

  it('throws when a future startDate with no endDate would resolve to start > end', () => {
    const startDate = new Date(Date.now() + 60 * 60 * 1000);
    expect(() => resolveDateRange({ startDate })).toThrow(ValidationError);
  });

  it('rejects a resolved range wider than the configured maximum (unbounded-query protection)', () => {
    const startDate = new Date('2020-01-01T00:00:00.000Z');
    const endDate = new Date('2026-01-01T00:00:00.000Z');
    expect(() => resolveDateRange({ startDate, endDate })).toThrow(ValidationError);
  });
});

describe('resolveInterval', () => {
  it('uses the explicit interval when given, regardless of range width', () => {
    const wideRange = {
      start: new Date('2026-01-01T00:00:00Z'),
      end: new Date('2026-02-01T00:00:00Z'),
    };
    expect(resolveInterval('hour', wideRange)).toBe('hour');
  });

  it('auto-selects hourly for a range of 48 hours or less', () => {
    const range = {
      start: new Date('2026-01-01T00:00:00Z'),
      end: new Date('2026-01-02T00:00:00Z'),
    };
    expect(resolveInterval(undefined, range)).toBe('hour');
  });

  it('auto-selects daily for a range wider than 48 hours', () => {
    const range = {
      start: new Date('2026-01-01T00:00:00Z'),
      end: new Date('2026-01-10T00:00:00Z'),
    };
    expect(resolveInterval(undefined, range)).toBe('day');
  });
});

describe('computeBucketCount / generateBucketBoundaries (UTC alignment)', () => {
  it('computes 24 hourly buckets for a 24h range', () => {
    const range = {
      start: new Date('2026-01-01T00:00:00Z'),
      end: new Date('2026-01-02T00:00:00Z'),
    };
    expect(computeBucketCount(range, 'hour')).toBe(24);
  });

  it('generates hour boundaries aligned exactly to UTC hour marks', () => {
    const range = {
      start: new Date('2026-01-01T14:37:00Z'),
      end: new Date('2026-01-01T16:10:00Z'),
    };
    const boundaries = generateBucketBoundaries(range, 'hour');
    expect(boundaries.map((d) => d.toISOString())).toEqual([
      '2026-01-01T14:00:00.000Z',
      '2026-01-01T15:00:00.000Z',
      '2026-01-01T16:00:00.000Z',
    ]);
  });

  it('generates day boundaries aligned exactly to UTC midnight', () => {
    const range = {
      start: new Date('2026-01-01T14:37:00Z'),
      end: new Date('2026-01-03T02:00:00Z'),
    };
    const boundaries = generateBucketBoundaries(range, 'day');
    expect(boundaries.map((d) => d.toISOString())).toEqual([
      '2026-01-01T00:00:00.000Z',
      '2026-01-02T00:00:00.000Z',
      '2026-01-03T00:00:00.000Z',
    ]);
  });
});

describe('getSummary', () => {
  const RANGE_INPUT = {
    startDate: new Date('2026-01-01T00:00:00Z'),
    endDate: new Date('2026-01-02T00:00:00Z'),
  };

  function mockAllZero() {
    vi.mocked(dashboardRepository.countEventsInRange).mockResolvedValue(0);
    vi.mocked(dashboardRepository.countDistinctSourceIpsForTypes).mockResolvedValue(0);
    vi.mocked(dashboardRepository.countAlertsInRange).mockResolvedValue(0);
    vi.mocked(dashboardRepository.countOpenAlerts).mockResolvedValue(0);
    vi.mocked(dashboardRepository.countActiveIncidents).mockResolvedValue(0);
  }

  it('total events: passes the resolved range straight through with no type filter', async () => {
    mockAllZero();
    await getSummary(RANGE_INPUT);
    expect(dashboardRepository.countEventsInRange).toHaveBeenCalledWith({
      start: RANGE_INPUT.startDate,
      end: RANGE_INPUT.endDate,
    });
  });

  it('failed logins: counted via countEventsInRange with type LOGIN_FAILURE', async () => {
    mockAllZero();
    await getSummary(RANGE_INPUT);
    expect(dashboardRepository.countEventsInRange).toHaveBeenCalledWith(
      { start: RANGE_INPUT.startDate, end: RANGE_INPUT.endDate },
      'LOGIN_FAILURE',
    );
  });

  it('critical alerts: counted via countAlertsInRange with severity CRITICAL', async () => {
    mockAllZero();
    await getSummary(RANGE_INPUT);
    expect(dashboardRepository.countAlertsInRange).toHaveBeenCalledWith(expect.anything(), {
      severity: 'CRITICAL',
    });
  });

  it('resolved alerts: counted via countAlertsInRange with status RESOLVED', async () => {
    mockAllZero();
    await getSummary(RANGE_INPUT);
    expect(dashboardRepository.countAlertsInRange).toHaveBeenCalledWith(expect.anything(), {
      status: 'RESOLVED',
    });
  });

  it('active incidents: counted via the current-state snapshot, exact active-status set, no range', async () => {
    mockAllZero();
    await getSummary(RANGE_INPUT);
    expect(dashboardRepository.countActiveIncidents).toHaveBeenCalledWith([
      'OPEN',
      'INVESTIGATING',
      'CONTAINED',
    ]);
  });

  it('open alerts: counted via the current-state snapshot with no range argument at all', async () => {
    mockAllZero();
    await getSummary(RANGE_INPUT);
    expect(dashboardRepository.countOpenAlerts).toHaveBeenCalledWith();
  });

  it('suspicious IPs: counted using exactly SUSPICIOUS_EVENT_TYPES, not an arbitrary/invented set', async () => {
    mockAllZero();
    await getSummary(RANGE_INPUT);
    expect(dashboardRepository.countDistinctSourceIpsForTypes).toHaveBeenCalledWith(
      expect.anything(),
      SUSPICIOUS_EVENT_TYPES,
    );
    expect(SUSPICIOUS_EVENT_TYPES).toEqual([
      'MULTIPLE_FAILED_LOGINS',
      'SUSPICIOUS_IP',
      'SUSPICIOUS_DOMAIN',
      'UNUSUAL_ACCESS',
      'API_ABUSE',
      'RATE_LIMIT_TRIGGERED',
    ]);
  });

  it('an empty dataset returns zeros for every metric, not undefined/null/NaN', async () => {
    mockAllZero();
    const result = await getSummary(RANGE_INPUT);
    expect(result).toMatchObject({
      totalEvents: 0,
      criticalAlerts: 0,
      activeIncidents: 0,
      failedLogins: 0,
      suspiciousIps: 0,
      openAlerts: 0,
      resolvedAlerts: 0,
    });
  });

  it('echoes the resolved range in the response', async () => {
    mockAllZero();
    const result = await getSummary(RANGE_INPUT);
    expect(result.range).toEqual({
      startDate: RANGE_INPUT.startDate,
      endDate: RANGE_INPUT.endDate,
    });
  });
});

describe('getTrends', () => {
  const RANGE_INPUT = {
    startDate: new Date('2026-01-01T00:00:00Z'),
    endDate: new Date('2026-01-01T02:00:00Z'),
  };

  it('uses the requested interval and zero-fills every bucket with no matching data', async () => {
    vi.mocked(dashboardRepository.eventTrendBuckets).mockResolvedValue([]);
    vi.mocked(dashboardRepository.alertTrendBuckets).mockResolvedValue([]);
    vi.mocked(dashboardRepository.incidentTrendBuckets).mockResolvedValue([]);

    const result = await getTrends(RANGE_INPUT, 'hour');

    expect(result.interval).toBe('hour');
    expect(result.points).toHaveLength(3);
    for (const point of result.points) {
      expect(point).toMatchObject({
        eventCount: 0,
        alertCount: 0,
        incidentCount: 0,
        failedLoginCount: 0,
      });
    }
  });

  it('merges event/alert/incident/failedLogin counts into the matching bucket by timestamp', async () => {
    const bucket = new Date('2026-01-01T01:00:00.000Z');
    vi.mocked(dashboardRepository.eventTrendBuckets).mockResolvedValue([
      { bucket, eventCount: 10, failedLoginCount: 4 },
    ]);
    vi.mocked(dashboardRepository.alertTrendBuckets).mockResolvedValue([{ bucket, alertCount: 2 }]);
    vi.mocked(dashboardRepository.incidentTrendBuckets).mockResolvedValue([
      { bucket, incidentCount: 1 },
    ]);

    const result = await getTrends(RANGE_INPUT, 'hour');
    const filled = result.points.find((p) => p.bucket.getTime() === bucket.getTime());
    expect(filled).toMatchObject({
      eventCount: 10,
      failedLoginCount: 4,
      alertCount: 2,
      incidentCount: 1,
    });

    const other = result.points.find((p) => p.bucket.getTime() !== bucket.getTime());
    expect(other).toMatchObject({
      eventCount: 0,
      failedLoginCount: 0,
      alertCount: 0,
      incidentCount: 0,
    });
  });

  it('auto-selects daily buckets for a wide range with no explicit interval', async () => {
    vi.mocked(dashboardRepository.eventTrendBuckets).mockResolvedValue([]);
    vi.mocked(dashboardRepository.alertTrendBuckets).mockResolvedValue([]);
    vi.mocked(dashboardRepository.incidentTrendBuckets).mockResolvedValue([]);

    const result = await getTrends({
      startDate: new Date('2026-01-01T00:00:00Z'),
      endDate: new Date('2026-01-08T00:00:00Z'),
    });

    expect(result.interval).toBe('day');
    expect(dashboardRepository.eventTrendBuckets).toHaveBeenCalledWith('day', expect.anything());
  });

  it('rejects an excessive range/interval combination before querying the database', async () => {
    await expect(
      getTrends(
        { startDate: new Date('2020-01-01T00:00:00Z'), endDate: new Date('2020-04-01T00:00:00Z') },
        'hour',
      ),
    ).rejects.toThrow(ValidationError);
    expect(dashboardRepository.eventTrendBuckets).not.toHaveBeenCalled();
  });
});

describe('getSeverityDistribution', () => {
  const RANGE_INPUT = {
    startDate: new Date('2026-01-01T00:00:00Z'),
    endDate: new Date('2026-01-02T00:00:00Z'),
  };

  it('returns all four severities in fixed LOW->CRITICAL order, zero-filling any missing', async () => {
    vi.mocked(dashboardRepository.alertSeverityDistribution).mockResolvedValue([
      { severity: 'CRITICAL', count: 3 },
      { severity: 'LOW', count: 5 },
    ]);
    const result = await getSeverityDistribution(RANGE_INPUT);
    expect(result.distribution).toEqual([
      { severity: 'LOW', count: 5 },
      { severity: 'MEDIUM', count: 0 },
      { severity: 'HIGH', count: 0 },
      { severity: 'CRITICAL', count: 3 },
    ]);
  });

  it('returns all zeros for a fully empty dataset, not an empty array', async () => {
    vi.mocked(dashboardRepository.alertSeverityDistribution).mockResolvedValue([]);
    const result = await getSeverityDistribution(RANGE_INPUT);
    expect(result.distribution).toEqual([
      { severity: 'LOW', count: 0 },
      { severity: 'MEDIUM', count: 0 },
      { severity: 'HIGH', count: 0 },
      { severity: 'CRITICAL', count: 0 },
    ]);
  });
});

describe('getTimeline', () => {
  const RANGE_INPUT = {
    startDate: new Date('2026-01-01T00:00:00Z'),
    endDate: new Date('2026-01-02T00:00:00Z'),
  };

  function makeEvent(overrides: Partial<{ id: string; createdAt: Date }> = {}) {
    return {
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
      createdAt: new Date('2026-01-01T10:00:00Z'),
      ...overrides,
    };
  }

  function makeAlert(overrides: Partial<{ id: string; createdAt: Date }> = {}) {
    return {
      id: 'alert-1',
      title: 'Brute-force login attempts detected',
      description: 'x',
      severity: 'HIGH',
      status: 'OPEN',
      sourceIp: '203.0.113.7',
      ruleId: 'BRUTE_FORCE_LOGIN',
      dedupeKey: 'k',
      metadata: {},
      assignedToId: null,
      createdAt: new Date('2026-01-01T11:00:00Z'),
      updatedAt: new Date('2026-01-01T11:00:00Z'),
      resolvedAt: null,
      ...overrides,
    };
  }

  function makeIncident(overrides: Partial<{ id: string; createdAt: Date }> = {}) {
    return {
      id: 'incident-1',
      title: 'Investigate brute-force campaign',
      description: 'x',
      severity: 'HIGH',
      status: 'OPEN',
      assignedToId: null,
      createdById: 'user-1',
      createdAt: new Date('2026-01-01T12:00:00Z'),
      updatedAt: new Date('2026-01-01T12:00:00Z'),
      resolvedAt: null,
      ...overrides,
    };
  }

  it('normalizes each source into {timestamp, type, severity, source, summary, referenceId} — nothing else', async () => {
    vi.mocked(dashboardRepository.recentEventsForTimeline).mockResolvedValue([
      makeEvent(),
    ] as never);
    vi.mocked(dashboardRepository.recentAlertsForTimeline).mockResolvedValue([]);
    vi.mocked(dashboardRepository.recentIncidentsForTimeline).mockResolvedValue([]);

    const result = await getTimeline(RANGE_INPUT, 50);
    expect(result.entries).toHaveLength(1);
    expect(Object.keys(result.entries[0]!).sort()).toEqual(
      ['timestamp', 'type', 'severity', 'source', 'summary', 'referenceId'].sort(),
    );
    expect(result.entries[0]).toMatchObject({
      source: 'SecurityEvent',
      type: 'LOGIN_FAILURE',
      referenceId: 'evt-1',
    });
  });

  it('merges mixed SecurityEvent/Alert/Incident sources into one newest-first feed', async () => {
    vi.mocked(dashboardRepository.recentEventsForTimeline).mockResolvedValue([
      makeEvent({ id: 'evt-early', createdAt: new Date('2026-01-01T09:00:00Z') }),
    ] as never);
    vi.mocked(dashboardRepository.recentAlertsForTimeline).mockResolvedValue([
      makeAlert({ id: 'alert-mid', createdAt: new Date('2026-01-01T11:00:00Z') }),
    ] as never);
    vi.mocked(dashboardRepository.recentIncidentsForTimeline).mockResolvedValue([
      makeIncident({ id: 'incident-latest', createdAt: new Date('2026-01-01T13:00:00Z') }),
    ] as never);

    const result = await getTimeline(RANGE_INPUT, 50);
    expect(result.entries.map((e) => e.referenceId)).toEqual([
      'incident-latest',
      'alert-mid',
      'evt-early',
    ]);
    expect(result.entries.map((e) => e.source)).toEqual(['Incident', 'Alert', 'SecurityEvent']);
  });

  it('breaks a tie between equal timestamps deterministically by referenceId descending', async () => {
    const sameInstant = new Date('2026-01-01T10:00:00Z');
    vi.mocked(dashboardRepository.recentEventsForTimeline).mockResolvedValue([
      makeEvent({ id: 'evt-aaa', createdAt: sameInstant }),
    ] as never);
    vi.mocked(dashboardRepository.recentAlertsForTimeline).mockResolvedValue([
      makeAlert({ id: 'evt-zzz', createdAt: sameInstant }),
    ] as never);
    vi.mocked(dashboardRepository.recentIncidentsForTimeline).mockResolvedValue([]);

    const resultA = await getTimeline(RANGE_INPUT, 50);
    const resultB = await getTimeline(RANGE_INPUT, 50);
    expect(resultA.entries.map((e) => e.referenceId)).toEqual(['evt-zzz', 'evt-aaa']);
    expect(resultB.entries.map((e) => e.referenceId)).toEqual(
      resultA.entries.map((e) => e.referenceId),
    );
  });

  it('enforces the limit after merging, even when every source independently stays under it', async () => {
    vi.mocked(dashboardRepository.recentEventsForTimeline).mockResolvedValue([
      makeEvent({ id: 'e1' }),
      makeEvent({ id: 'e2' }),
    ] as never);
    vi.mocked(dashboardRepository.recentAlertsForTimeline).mockResolvedValue([
      makeAlert({ id: 'a1' }),
    ] as never);
    vi.mocked(dashboardRepository.recentIncidentsForTimeline).mockResolvedValue([
      makeIncident({ id: 'i1' }),
    ] as never);

    const result = await getTimeline(RANGE_INPUT, 2);
    expect(result.entries).toHaveLength(2);
  });

  it('never includes a password/token/secret field on any timeline entry (structural: the DTO mapping has no such field to leak)', async () => {
    vi.mocked(dashboardRepository.recentEventsForTimeline).mockResolvedValue([
      makeEvent(),
    ] as never);
    vi.mocked(dashboardRepository.recentAlertsForTimeline).mockResolvedValue([
      makeAlert(),
    ] as never);
    vi.mocked(dashboardRepository.recentIncidentsForTimeline).mockResolvedValue([
      makeIncident(),
    ] as never);

    const result = await getTimeline(RANGE_INPUT, 50);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('passwordHash');
    expect(serialized).not.toContain('tokenHash');
    expect(serialized).not.toContain('assignedToId');
    expect(serialized).not.toContain('createdById');
  });
});

describe('getTopSources', () => {
  const RANGE_INPUT = {
    startDate: new Date('2026-01-01T00:00:00Z'),
    endDate: new Date('2026-01-02T00:00:00Z'),
  };

  it('enriches each top source with its failedLoginCount and alertCount', async () => {
    vi.mocked(dashboardRepository.topSourcesByEventCount).mockResolvedValue([
      { sourceIp: '203.0.113.7', eventCount: 20 },
      { sourceIp: '198.51.100.9', eventCount: 8 },
    ]);
    vi.mocked(dashboardRepository.failedLoginCountsForSourceIps).mockResolvedValue([
      { sourceIp: '203.0.113.7', failedLoginCount: 6 },
    ]);
    vi.mocked(dashboardRepository.alertCountsForSourceIps).mockResolvedValue([
      { sourceIp: '203.0.113.7', alertCount: 2 },
    ]);

    const result = await getTopSources(RANGE_INPUT, 10);
    expect(result.sources).toEqual([
      { sourceIp: '203.0.113.7', eventCount: 20, failedLoginCount: 6, alertCount: 2 },
      { sourceIp: '198.51.100.9', eventCount: 8, failedLoginCount: 0, alertCount: 0 },
    ]);
  });

  it('preserves the ranking order returned by topSourcesByEventCount — enrichment never re-sorts', async () => {
    vi.mocked(dashboardRepository.topSourcesByEventCount).mockResolvedValue([
      { sourceIp: 'b.b.b.b', eventCount: 5 },
      { sourceIp: 'a.a.a.a', eventCount: 5 },
    ]);
    vi.mocked(dashboardRepository.failedLoginCountsForSourceIps).mockResolvedValue([]);
    vi.mocked(dashboardRepository.alertCountsForSourceIps).mockResolvedValue([]);

    const result = await getTopSources(RANGE_INPUT, 10);
    expect(result.sources.map((s) => s.sourceIp)).toEqual(['b.b.b.b', 'a.a.a.a']);
  });

  it('issues exactly one enrichment query per dimension regardless of how many sources are returned (no N+1)', async () => {
    vi.mocked(dashboardRepository.topSourcesByEventCount).mockResolvedValue(
      Array.from({ length: 10 }, (_, i) => ({ sourceIp: `10.0.0.${i}`, eventCount: 10 - i })),
    );
    vi.mocked(dashboardRepository.failedLoginCountsForSourceIps).mockResolvedValue([]);
    vi.mocked(dashboardRepository.alertCountsForSourceIps).mockResolvedValue([]);

    await getTopSources(RANGE_INPUT, 10);
    expect(dashboardRepository.failedLoginCountsForSourceIps).toHaveBeenCalledTimes(1);
    expect(dashboardRepository.alertCountsForSourceIps).toHaveBeenCalledTimes(1);
  });
});
