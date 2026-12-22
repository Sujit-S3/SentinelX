import type {
  Alert,
  AlertSeverity,
  AlertStatus,
  EventType,
  Incident,
  IncidentStatus,
  SecurityEvent,
} from '@prisma/client';
import { Prisma } from '@prisma/client';
import type { DashboardInterval } from '../validators/dashboard.validators';
import { prisma } from './prismaClient';

export interface DateRange {
  start: Date;
  end: Date;
}

/** Placeholder/non-address values that must never be treated as a real
 *  "top source" — `''` defensively, and `'unknown'` because
 *  securityEvent.controller.ts's ingestion path literally falls back to
 *  that string when neither a client-supplied sourceIp nor req.ip is
 *  available. Matching this exact literal is what makes the exclusion
 *  meaningful rather than speculative. */
const EXCLUDED_SOURCE_IPS = ['', 'unknown'];

function rangeWhere(range: DateRange) {
  return { gte: range.start, lte: range.end };
}

// ---------------------------------------------------------------------------
// Summary counts
// ---------------------------------------------------------------------------

export interface AlertCountFilters {
  severity?: AlertSeverity;
  status?: AlertStatus;
}

export const dashboardRepository = {
  /** totalEvents (no type) / failedLogins (type = LOGIN_FAILURE) — both
   *  served by SecurityEvent's existing [createdAt] / [type, createdAt]
   *  indexes. */
  countEventsInRange(range: DateRange, type?: EventType): Promise<number> {
    return prisma.securityEvent.count({
      where: { createdAt: rangeWhere(range), ...(type ? { type } : {}) },
    });
  },

  /** suspiciousIps: distinct sourceIp values among the given event types
   *  within range. Which types count as "suspicious" is a metric
   *  definition, not a database concern — owned by dashboard.service.ts's
   *  SUSPICIOUS_EVENT_TYPES, passed in here. `type IN (...)` against the
   *  existing [type, createdAt] index lets Postgres range-scan each
   *  matching type's slice rather than a full scan. */
  async countDistinctSourceIpsForTypes(
    range: DateRange,
    types: readonly EventType[],
  ): Promise<number> {
    const rows = await prisma.securityEvent.findMany({
      where: { type: { in: [...types] }, createdAt: rangeWhere(range) },
      select: { sourceIp: true },
      distinct: ['sourceIp'],
    });
    return rows.length;
  },

  /** criticalAlerts (severity=CRITICAL) / resolvedAlerts (status=RESOLVED),
   *  both scoped by createdAt range — see Alert's new [severity, createdAt]
   *  index (criticalAlerts) and existing [status, createdAt] (resolvedAlerts). */
  countAlertsInRange(range: DateRange, filters: AlertCountFilters): Promise<number> {
    return prisma.alert.count({
      where: {
        createdAt: rangeWhere(range),
        ...(filters.severity ? { severity: filters.severity } : {}),
        ...(filters.status ? { status: filters.status } : {}),
      },
    });
  },

  /** openAlerts: a current-state snapshot, deliberately NOT bound by the
   *  requested time range — see dashboard.service.ts's getSummary for the
   *  full "snapshot vs. range-bound" rationale. Served by the existing
   *  [status, createdAt] index (status alone as its leading column). */
  countOpenAlerts(): Promise<number> {
    return prisma.alert.count({ where: { status: 'OPEN' } });
  },

  /** activeIncidents: current-state snapshot, not time-bound. Which
   *  statuses count as "active" is a metric definition owned by
   *  dashboard.service.ts's ACTIVE_INCIDENT_STATUSES, passed in here.
   *  Served by the existing Incident [status, createdAt] index: a
   *  multi-value `status IN (...)` filter uses that index's leading
   *  column as N contiguous range scans. */
  countActiveIncidents(statuses: readonly IncidentStatus[]): Promise<number> {
    return prisma.incident.count({ where: { status: { in: [...statuses] } } });
  },

  // -------------------------------------------------------------------------
  // Trends (time-bucketed aggregates)
  // -------------------------------------------------------------------------

  /**
   * Database-side bucketing via `date_trunc`, not application-side —
   * Prisma's `groupBy` can only group by a real column's exact value, not
   * a truncated expression of one, so there is no way to express "count
   * per hour/day bucket" through the normal query API. This is the one
   * place in the whole codebase (besides the trivial `SELECT 1` health
   * probe) that uses `$queryRaw`, and only for this reason.
   *
   * Safety: `interval`/`start`/`end` are all passed as genuine bind
   * parameters via Prisma's `Prisma.sql` tagged template (never string-
   * interpolated) — `interval` is additionally constrained to the fixed
   * `DashboardInterval` union (`'hour' | 'day'`) by the type system and,
   * before that, by trendsQuerySchema's `z.enum`, so it can never carry
   * arbitrary text even though `date_trunc`'s first argument is a plain
   * `text` parameter. All table/column names are static SQL text, never a
   * variable. `count(*)` results are cast to `::int` (not left as
   * Postgres's default `bigint`) so Prisma deserializes them as ordinary
   * JS numbers rather than `BigInt`.
   *
   * UTC alignment: `"createdAt" AT TIME ZONE 'UTC'` converts the
   * `timestamptz` to a naive UTC wall-clock `timestamp` *before*
   * `date_trunc`, and the result is converted back with a second `AT TIME
   * ZONE 'UTC'`. Without this, `date_trunc` would truncate using the
   * database session's own `timezone` setting, which this application
   * never controls or guarantees is UTC — see docs/architecture.md's
   * "Dashboard Aggregation & Metric Definitions" (Timezone semantics).
   */
  eventTrendBuckets(
    interval: DashboardInterval,
    range: DateRange,
  ): Promise<{ bucket: Date; eventCount: number; failedLoginCount: number }[]> {
    return prisma.$queryRaw<
      { bucket: Date; eventCount: number; failedLoginCount: number }[]
    >(Prisma.sql`
      SELECT
        (date_trunc(${interval}, "createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS bucket,
        count(*)::int AS "eventCount",
        count(*) FILTER (WHERE "type" = 'LOGIN_FAILURE')::int AS "failedLoginCount"
      FROM "SecurityEvent"
      WHERE "createdAt" >= ${range.start} AND "createdAt" <= ${range.end}
      GROUP BY bucket
      ORDER BY bucket ASC
    `);
  },

  /** Same bucketing approach as eventTrendBuckets — see its doc comment. */
  alertTrendBuckets(
    interval: DashboardInterval,
    range: DateRange,
  ): Promise<{ bucket: Date; alertCount: number }[]> {
    return prisma.$queryRaw<{ bucket: Date; alertCount: number }[]>(Prisma.sql`
      SELECT
        (date_trunc(${interval}, "createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS bucket,
        count(*)::int AS "alertCount"
      FROM "Alert"
      WHERE "createdAt" >= ${range.start} AND "createdAt" <= ${range.end}
      GROUP BY bucket
      ORDER BY bucket ASC
    `);
  },

  /** Same bucketing approach as eventTrendBuckets — see its doc comment. */
  incidentTrendBuckets(
    interval: DashboardInterval,
    range: DateRange,
  ): Promise<{ bucket: Date; incidentCount: number }[]> {
    return prisma.$queryRaw<{ bucket: Date; incidentCount: number }[]>(Prisma.sql`
      SELECT
        (date_trunc(${interval}, "createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS bucket,
        count(*)::int AS "incidentCount"
      FROM "Incident"
      WHERE "createdAt" >= ${range.start} AND "createdAt" <= ${range.end}
      GROUP BY bucket
      ORDER BY bucket ASC
    `);
  },

  // -------------------------------------------------------------------------
  // Severity distribution
  // -------------------------------------------------------------------------

  /** A real-column groupBy (severity is an actual field, not a truncated
   *  expression) — unlike trend bucketing, Prisma's native API fully
   *  covers this, so no raw SQL is used here. */
  async alertSeverityDistribution(
    range: DateRange,
  ): Promise<{ severity: AlertSeverity; count: number }[]> {
    const rows = await prisma.alert.groupBy({
      by: ['severity'],
      where: { createdAt: rangeWhere(range) },
      _count: { _all: true },
    });
    return rows.map((row) => ({ severity: row.severity, count: row._count._all }));
  },

  // -------------------------------------------------------------------------
  // Timeline
  // -------------------------------------------------------------------------

  /** Bounded `ORDER BY createdAt DESC LIMIT` per source table — fetching up
   *  to `limit` rows from each of the three tables (not more) is provably
   *  sufficient to compute the correct merged top-`limit` timeline: no
   *  single table can contribute more than `limit` rows to that result
   *  regardless of how the other two are distributed. See
   *  dashboard.service.ts's getTimeline for the merge/sort. */
  recentEventsForTimeline(range: DateRange, limit: number): Promise<SecurityEvent[]> {
    return prisma.securityEvent.findMany({
      where: { createdAt: rangeWhere(range) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
  },

  recentAlertsForTimeline(range: DateRange, limit: number): Promise<Alert[]> {
    return prisma.alert.findMany({
      where: { createdAt: rangeWhere(range) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
  },

  recentIncidentsForTimeline(range: DateRange, limit: number): Promise<Incident[]> {
    return prisma.incident.findMany({
      where: { createdAt: rangeWhere(range) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
  },

  // -------------------------------------------------------------------------
  // Top sources
  // -------------------------------------------------------------------------

  /** The top `limit` source IPs by total event count within range —
   *  excludes empty/'unknown' IPs (see EXCLUDED_SOURCE_IPS). Ordered by
   *  count desc, then sourceIp asc as a deterministic tiebreaker (Prisma's
   *  groupBy has no natural secondary key for tied counts otherwise). */
  async topSourcesByEventCount(
    range: DateRange,
    limit: number,
  ): Promise<{ sourceIp: string; eventCount: number }[]> {
    const rows = await prisma.securityEvent.groupBy({
      by: ['sourceIp'],
      where: { createdAt: rangeWhere(range), sourceIp: { notIn: EXCLUDED_SOURCE_IPS } },
      _count: { _all: true },
      orderBy: [{ _count: { sourceIp: 'desc' } }, { sourceIp: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({ sourceIp: row.sourceIp, eventCount: row._count._all }));
  },

  /** Scoped to exactly the given sourceIps (the winners of
   *  topSourcesByEventCount above) — one bounded query, not one per IP. */
  async failedLoginCountsForSourceIps(
    range: DateRange,
    sourceIps: string[],
  ): Promise<{ sourceIp: string; failedLoginCount: number }[]> {
    if (sourceIps.length === 0) return [];
    const rows = await prisma.securityEvent.groupBy({
      by: ['sourceIp'],
      where: { createdAt: rangeWhere(range), type: 'LOGIN_FAILURE', sourceIp: { in: sourceIps } },
      _count: { _all: true },
    });
    return rows.map((row) => ({ sourceIp: row.sourceIp, failedLoginCount: row._count._all }));
  },

  /** Same one-bounded-query-not-per-IP shape as failedLoginCountsForSourceIps.
   *  Alert.sourceIp is nullable, but `in: sourceIps` (a list of real IP
   *  strings) never matches null rows, so no separate null guard is needed. */
  async alertCountsForSourceIps(
    range: DateRange,
    sourceIps: string[],
  ): Promise<{ sourceIp: string; alertCount: number }[]> {
    if (sourceIps.length === 0) return [];
    const rows = await prisma.alert.groupBy({
      by: ['sourceIp'],
      where: { createdAt: rangeWhere(range), sourceIp: { in: sourceIps } },
      _count: { _all: true },
    });
    return rows.map((row) => ({ sourceIp: row.sourceIp as string, alertCount: row._count._all }));
  },
};
