import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/prismaClient', () => ({
  prisma: {
    securityEvent: { count: vi.fn(), findMany: vi.fn(), groupBy: vi.fn() },
    alert: { count: vi.fn(), findMany: vi.fn(), groupBy: vi.fn() },
    incident: { count: vi.fn(), findMany: vi.fn() },
    $queryRaw: vi.fn(),
  },
}));

import { dashboardRepository } from '../../src/repositories/dashboard.repository';
import { prisma } from '../../src/repositories/prismaClient';

const RANGE = {
  start: new Date('2026-01-01T00:00:00.000Z'),
  end: new Date('2026-01-02T00:00:00.000Z'),
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('dashboardRepository.countEventsInRange', () => {
  it('counts within the range with no type filter (totalEvents)', async () => {
    vi.mocked(prisma.securityEvent.count).mockResolvedValue(42);
    const result = await dashboardRepository.countEventsInRange(RANGE);
    expect(result).toBe(42);
    expect(prisma.securityEvent.count).toHaveBeenCalledWith({
      where: { createdAt: { gte: RANGE.start, lte: RANGE.end } },
    });
  });

  it('adds a type filter when given (failedLogins)', async () => {
    vi.mocked(prisma.securityEvent.count).mockResolvedValue(7);
    await dashboardRepository.countEventsInRange(RANGE, 'LOGIN_FAILURE');
    expect(prisma.securityEvent.count).toHaveBeenCalledWith({
      where: { createdAt: { gte: RANGE.start, lte: RANGE.end }, type: 'LOGIN_FAILURE' },
    });
  });
});

describe('dashboardRepository.countDistinctSourceIpsForTypes (suspiciousIps)', () => {
  it('filters by the given type list and range, and counts distinct sourceIp rows', async () => {
    vi.mocked(prisma.securityEvent.findMany).mockResolvedValue([
      { sourceIp: '1.1.1.1' },
      { sourceIp: '2.2.2.2' },
    ] as never);
    const result = await dashboardRepository.countDistinctSourceIpsForTypes(RANGE, [
      'SUSPICIOUS_IP',
      'API_ABUSE',
    ]);
    expect(result).toBe(2);
    expect(prisma.securityEvent.findMany).toHaveBeenCalledWith({
      where: {
        type: { in: ['SUSPICIOUS_IP', 'API_ABUSE'] },
        createdAt: { gte: RANGE.start, lte: RANGE.end },
      },
      select: { sourceIp: true },
      distinct: ['sourceIp'],
    });
  });
});

describe('dashboardRepository.countAlertsInRange', () => {
  it('filters by severity (criticalAlerts)', async () => {
    vi.mocked(prisma.alert.count).mockResolvedValue(3);
    await dashboardRepository.countAlertsInRange(RANGE, { severity: 'CRITICAL' });
    expect(prisma.alert.count).toHaveBeenCalledWith({
      where: { createdAt: { gte: RANGE.start, lte: RANGE.end }, severity: 'CRITICAL' },
    });
  });

  it('filters by status (resolvedAlerts)', async () => {
    vi.mocked(prisma.alert.count).mockResolvedValue(5);
    await dashboardRepository.countAlertsInRange(RANGE, { status: 'RESOLVED' });
    expect(prisma.alert.count).toHaveBeenCalledWith({
      where: { createdAt: { gte: RANGE.start, lte: RANGE.end }, status: 'RESOLVED' },
    });
  });
});

describe('dashboardRepository.countOpenAlerts / countActiveIncidents (current-state snapshots)', () => {
  it('countOpenAlerts filters only by status — never a createdAt range', async () => {
    vi.mocked(prisma.alert.count).mockResolvedValue(9);
    await dashboardRepository.countOpenAlerts();
    expect(prisma.alert.count).toHaveBeenCalledWith({ where: { status: 'OPEN' } });
  });

  it('countActiveIncidents filters only by the given status list — never a createdAt range', async () => {
    vi.mocked(prisma.incident.count).mockResolvedValue(4);
    await dashboardRepository.countActiveIncidents(['OPEN', 'INVESTIGATING', 'CONTAINED']);
    expect(prisma.incident.count).toHaveBeenCalledWith({
      where: { status: { in: ['OPEN', 'INVESTIGATING', 'CONTAINED'] } },
    });
  });
});

describe('dashboardRepository trend-bucket queries (raw SQL)', () => {
  it('eventTrendBuckets issues a parameterized $queryRaw call with the interval and range as bound values', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValue([]);
    await dashboardRepository.eventTrendBuckets('hour', RANGE);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    const sqlArg = vi.mocked(prisma.$queryRaw).mock.calls[0]?.[0] as {
      values: unknown[];
      strings: string[];
    };
    expect(sqlArg.values).toEqual(['hour', RANGE.start, RANGE.end]);
    const text = sqlArg.strings.join('?');
    expect(text).toContain('"SecurityEvent"');
    expect(text).toContain('date_trunc');
    expect(text).toContain("AT TIME ZONE 'UTC'");
    expect(text).toContain('LOGIN_FAILURE');
  });

  it('alertTrendBuckets queries the Alert table with the same bucketing shape', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValue([]);
    await dashboardRepository.alertTrendBuckets('day', RANGE);
    const sqlArg = vi.mocked(prisma.$queryRaw).mock.calls[0]?.[0] as {
      values: unknown[];
      strings: string[];
    };
    expect(sqlArg.values).toEqual(['day', RANGE.start, RANGE.end]);
    expect(sqlArg.strings.join('?')).toContain('"Alert"');
  });

  it('incidentTrendBuckets queries the Incident table with the same bucketing shape', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValue([]);
    await dashboardRepository.incidentTrendBuckets('day', RANGE);
    const sqlArg = vi.mocked(prisma.$queryRaw).mock.calls[0]?.[0] as {
      values: unknown[];
      strings: string[];
    };
    expect(sqlArg.values).toEqual(['day', RANGE.start, RANGE.end]);
    expect(sqlArg.strings.join('?')).toContain('"Incident"');
  });

  it('never interpolates the interval/dates directly into SQL text — every dynamic value travels as a bound parameter', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValue([]);
    await dashboardRepository.eventTrendBuckets('hour', RANGE);
    const sqlArg = vi.mocked(prisma.$queryRaw).mock.calls[0]?.[0] as {
      values: unknown[];
      strings: string[];
    };
    const staticText = sqlArg.strings.join('');
    expect(staticText).not.toContain('hour');
    expect(staticText).not.toContain(RANGE.start.toISOString());
  });
});

describe('dashboardRepository.alertSeverityDistribution', () => {
  it('groups Alert (never SecurityEvent) by severity within range', async () => {
    vi.mocked(prisma.alert.groupBy).mockResolvedValue([
      { severity: 'CRITICAL', _count: { _all: 2 } },
      { severity: 'LOW', _count: { _all: 5 } },
    ] as never);
    const result = await dashboardRepository.alertSeverityDistribution(RANGE);
    expect(prisma.alert.groupBy).toHaveBeenCalledWith({
      by: ['severity'],
      where: { createdAt: { gte: RANGE.start, lte: RANGE.end } },
      _count: { _all: true },
    });
    expect(result).toEqual([
      { severity: 'CRITICAL', count: 2 },
      { severity: 'LOW', count: 5 },
    ]);
  });
});

describe('dashboardRepository timeline queries', () => {
  it('recentEventsForTimeline orders by createdAt DESC then id DESC, bounded by limit', async () => {
    vi.mocked(prisma.securityEvent.findMany).mockResolvedValue([]);
    await dashboardRepository.recentEventsForTimeline(RANGE, 50);
    expect(prisma.securityEvent.findMany).toHaveBeenCalledWith({
      where: { createdAt: { gte: RANGE.start, lte: RANGE.end } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
    });
  });

  it('recentAlertsForTimeline uses the same bounded, deterministically-ordered shape', async () => {
    vi.mocked(prisma.alert.findMany).mockResolvedValue([]);
    await dashboardRepository.recentAlertsForTimeline(RANGE, 50);
    expect(prisma.alert.findMany).toHaveBeenCalledWith({
      where: { createdAt: { gte: RANGE.start, lte: RANGE.end } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
    });
  });

  it('recentIncidentsForTimeline uses the same bounded, deterministically-ordered shape', async () => {
    vi.mocked(prisma.incident.findMany).mockResolvedValue([]);
    await dashboardRepository.recentIncidentsForTimeline(RANGE, 50);
    expect(prisma.incident.findMany).toHaveBeenCalledWith({
      where: { createdAt: { gte: RANGE.start, lte: RANGE.end } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
    });
  });
});

describe('dashboardRepository.topSourcesByEventCount', () => {
  it('excludes empty and "unknown" source IPs (mandatory: null/unknown IP excluded)', async () => {
    vi.mocked(prisma.securityEvent.groupBy).mockResolvedValue([]);
    await dashboardRepository.topSourcesByEventCount(RANGE, 10);
    const call = vi.mocked(prisma.securityEvent.groupBy).mock.calls[0]?.[0];
    expect(call?.where).toMatchObject({ sourceIp: { notIn: ['', 'unknown'] } });
  });

  it('orders by count descending, sourceIp ascending as a deterministic tiebreak, bounded by limit', async () => {
    vi.mocked(prisma.securityEvent.groupBy).mockResolvedValue([]);
    await dashboardRepository.topSourcesByEventCount(RANGE, 10);
    const call = vi.mocked(prisma.securityEvent.groupBy).mock.calls[0]?.[0];
    expect(call?.orderBy).toEqual([{ _count: { sourceIp: 'desc' } }, { sourceIp: 'asc' }]);
    expect(call?.take).toBe(10);
  });

  it('maps grouped rows to {sourceIp, eventCount}', async () => {
    vi.mocked(prisma.securityEvent.groupBy).mockResolvedValue([
      { sourceIp: '9.9.9.9', _count: { _all: 12 } },
    ] as never);
    const result = await dashboardRepository.topSourcesByEventCount(RANGE, 10);
    expect(result).toEqual([{ sourceIp: '9.9.9.9', eventCount: 12 }]);
  });
});

describe('dashboardRepository enrichment queries (failed logins / alerts for known sources)', () => {
  it('failedLoginCountsForSourceIps scopes to the given IPs in one query, not one per IP', async () => {
    vi.mocked(prisma.securityEvent.groupBy).mockResolvedValue([]);
    await dashboardRepository.failedLoginCountsForSourceIps(RANGE, ['1.1.1.1', '2.2.2.2']);
    expect(prisma.securityEvent.groupBy).toHaveBeenCalledTimes(1);
    const call = vi.mocked(prisma.securityEvent.groupBy).mock.calls[0]?.[0];
    expect(call?.where).toMatchObject({
      type: 'LOGIN_FAILURE',
      sourceIp: { in: ['1.1.1.1', '2.2.2.2'] },
    });
  });

  it('failedLoginCountsForSourceIps short-circuits to [] without a query when given no IPs', async () => {
    const result = await dashboardRepository.failedLoginCountsForSourceIps(RANGE, []);
    expect(result).toEqual([]);
    expect(prisma.securityEvent.groupBy).not.toHaveBeenCalled();
  });

  it('alertCountsForSourceIps scopes to the given IPs in one query, not one per IP', async () => {
    vi.mocked(prisma.alert.groupBy).mockResolvedValue([]);
    await dashboardRepository.alertCountsForSourceIps(RANGE, ['1.1.1.1', '2.2.2.2']);
    expect(prisma.alert.groupBy).toHaveBeenCalledTimes(1);
    const call = vi.mocked(prisma.alert.groupBy).mock.calls[0]?.[0];
    expect(call?.where).toMatchObject({ sourceIp: { in: ['1.1.1.1', '2.2.2.2'] } });
  });

  it('alertCountsForSourceIps short-circuits to [] without a query when given no IPs', async () => {
    const result = await dashboardRepository.alertCountsForSourceIps(RANGE, []);
    expect(result).toEqual([]);
    expect(prisma.alert.groupBy).not.toHaveBeenCalled();
  });
});
