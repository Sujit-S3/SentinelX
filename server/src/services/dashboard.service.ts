import type {
  Alert,
  AlertSeverity,
  EventType,
  Incident,
  IncidentStatus,
  SecurityEvent,
} from '@prisma/client';
import { dashboardRepository, type DateRange } from '../repositories/dashboard.repository';
import type { DashboardInterval } from '../validators/dashboard.validators';
import { ValidationError } from '../utils/errors';
import { config } from '../config';

// ---------------------------------------------------------------------------
// Metric definitions — see docs/architecture.md's "Dashboard Aggregation &
// Metric Definitions" for the same table in prose form. Every dashboard
// number traces back to exactly one of these.
// ---------------------------------------------------------------------------

/** SecurityEvent types that represent a *detected suspicious condition*,
 *  as opposed to routine auth traffic (LOGIN_SUCCESS/LOGIN_FAILURE — the
 *  raw signal brute-force/suspicious-login detection consumes, not
 *  suspicion itself) or PRIVILEGE_CHANGE (an account-change event, not a
 *  network/IP-behavior signal). This is the exact, documented definition
 *  of `suspiciousIps` below — never invented ad hoc. */
export const SUSPICIOUS_EVENT_TYPES: readonly EventType[] = [
  'MULTIPLE_FAILED_LOGINS',
  'SUSPICIOUS_IP',
  'SUSPICIOUS_DOMAIN',
  'UNUSUAL_ACCESS',
  'API_ABUSE',
  'RATE_LIMIT_TRIGGERED',
];

/** Incident statuses counted as "active" for the summary's activeIncidents
 *  metric — everything except the two terminal states (RESOLVED, CLOSED). */
const ACTIVE_INCIDENT_STATUSES: readonly IncidentStatus[] = ['OPEN', 'INVESTIGATING', 'CONTAINED'];

/** Fixed display order for severity-distribution — never alphabetical
 *  (CRITICAL, HIGH, LOW, MEDIUM would be a meaningless, misleading order
 *  for a threat-severity chart). Matches AlertSeverity's own declared
 *  enum order in schema.prisma. */
const SEVERITY_ORDER: readonly AlertSeverity[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

const DEFAULT_RANGE_MS = 24 * 60 * 60 * 1000; // 24 hours — the documented default for every endpoint below.
const AUTO_INTERVAL_THRESHOLD_MS = 48 * 60 * 60 * 1000; // see resolveInterval.
const INTERVAL_MS: Record<DashboardInterval, number> = { hour: 3_600_000, day: 86_400_000 };

// ---------------------------------------------------------------------------
// Range/interval resolution — the service-layer enforcement point for
// section 4's "no unbounded analytics queries" and section 13's "bounded
// resource usage" requirements. See dashboard.validators.ts's doc comment
// for why the maximum-range check lives here and not in the validator.
// ---------------------------------------------------------------------------

export interface DateRangeInput {
  startDate?: Date;
  endDate?: Date;
}

/**
 * Resolves the client's (possibly partial) date-range input into a
 * concrete `{start, end}` window:
 *   - neither given -> the last 24 hours, ending now
 *   - only startDate -> startDate through now
 *   - only endDate   -> the 24 hours ending at endDate
 *   - both given     -> exactly as given (already start<=end-checked by
 *                        the validator)
 * Then enforces the authoritative maximum-range cap against the *resolved*
 * window — this is what catches e.g. a lone `startDate` far enough in the
 * past that defaulting `endDate` to now() would otherwise produce an
 * unbounded scan, which the validator alone could never see coming since
 * it only validates what the client actually sent.
 */
export function resolveDateRange(input: DateRangeInput): DateRange {
  const end = input.endDate ?? new Date();
  const start = input.startDate ?? new Date(end.getTime() - DEFAULT_RANGE_MS);

  if (start > end) {
    // Reachable when the client supplies a future startDate with no
    // endDate, so endDate defaults to now() and lands before start — the
    // validator only checks start<=end when both are client-supplied.
    throw new ValidationError('startDate must not be after endDate');
  }

  const maxRangeMs = config.dashboard.maxRangeDays * 24 * 60 * 60 * 1000;
  if (end.getTime() - start.getTime() > maxRangeMs) {
    throw new ValidationError(`Date range must not exceed ${config.dashboard.maxRangeDays} days`);
  }

  return { start, end };
}

/**
 * `interval=hour|day` when explicit. Otherwise: a range of 48 hours or
 * less auto-selects hourly buckets (covering the documented "last 24
 * hours -> hourly" default case with headroom), anything wider
 * auto-selects daily — deterministic and documented, never arbitrary.
 */
export function resolveInterval(
  requested: DashboardInterval | undefined,
  range: DateRange,
): DashboardInterval {
  if (requested) return requested;
  return range.end.getTime() - range.start.getTime() <= AUTO_INTERVAL_THRESHOLD_MS ? 'hour' : 'day';
}

/** Pure — the number of buckets a given range/interval combination would
 *  produce. Exported separately from the throwing assertion below so both
 *  the guard and its exact arithmetic are independently testable. */
export function computeBucketCount(range: DateRange, interval: DashboardInterval): number {
  return Math.ceil((range.end.getTime() - range.start.getTime()) / INTERVAL_MS[interval]);
}

/** Rejects a range/interval combination that would generate a pathological
 *  number of trend points (e.g. hourly buckets over a 90-day range) rather
 *  than silently returning thousands of points — section 13's explicit
 *  requirement. */
function assertBucketCountWithinLimit(range: DateRange, interval: DashboardInterval): void {
  const bucketCount = computeBucketCount(range, interval);
  if (bucketCount > config.dashboard.trendsMaxBuckets) {
    throw new ValidationError(
      `The requested range at ${interval} resolution would produce ${bucketCount} points, exceeding the maximum of ${config.dashboard.trendsMaxBuckets} — narrow the range or use a coarser interval`,
    );
  }
}

/** Every UTC-aligned bucket start-timestamp between range.start and
 *  range.end, inclusive — pure epoch-millisecond floor division, which is
 *  always UTC-boundary-aligned by construction (no timezone/DST concept
 *  exists at the epoch-ms level). This must produce exactly the same
 *  boundaries as the database's `date_trunc(..., ts AT TIME ZONE 'UTC')`
 *  bucketing in dashboard.repository.ts, so the zero-fill merge below can
 *  match rows to buckets by exact timestamp. */
export function generateBucketBoundaries(range: DateRange, interval: DashboardInterval): Date[] {
  const ms = INTERVAL_MS[interval];
  const first = Math.floor(range.start.getTime() / ms) * ms;
  const boundaries: Date[] = [];
  for (let t = first; t <= range.end.getTime(); t += ms) {
    boundaries.push(new Date(t));
  }
  return boundaries;
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

export interface DashboardSummary {
  range: { startDate: Date; endDate: Date };
  totalEvents: number;
  criticalAlerts: number;
  activeIncidents: number;
  failedLogins: number;
  suspiciousIps: number;
  openAlerts: number;
  resolvedAlerts: number;
}

/**
 * Metric semantics (see docs/architecture.md for the full table):
 *   - totalEvents/failedLogins/criticalAlerts: counted by createdAt within
 *     the requested range.
 *   - resolvedAlerts: alerts *created* within the range that are currently
 *     RESOLVED — a completion-rate style metric ("of what came in during
 *     this window, how much is now resolved"), not "resolved during this
 *     window" (which would need a resolvedAt-based index nothing else in
 *     this schema uses — see docs/architecture.md for the full tradeoff).
 *   - openAlerts/activeIncidents: current-state *snapshots*, deliberately
 *     NOT bound by the requested range — outstanding work doesn't stop
 *     being outstanding just because it was created before the window.
 *   - suspiciousIps: distinct sourceIp values behind SUSPICIOUS_EVENT_TYPES
 *     within the range.
 */
export async function getSummary(input: DateRangeInput): Promise<DashboardSummary> {
  const range = resolveDateRange(input);

  const [
    totalEvents,
    failedLogins,
    suspiciousIps,
    criticalAlerts,
    resolvedAlerts,
    openAlerts,
    activeIncidents,
  ] = await Promise.all([
    dashboardRepository.countEventsInRange(range),
    dashboardRepository.countEventsInRange(range, 'LOGIN_FAILURE'),
    dashboardRepository.countDistinctSourceIpsForTypes(range, SUSPICIOUS_EVENT_TYPES),
    dashboardRepository.countAlertsInRange(range, { severity: 'CRITICAL' }),
    dashboardRepository.countAlertsInRange(range, { status: 'RESOLVED' }),
    dashboardRepository.countOpenAlerts(),
    dashboardRepository.countActiveIncidents(ACTIVE_INCIDENT_STATUSES),
  ]);

  return {
    range: { startDate: range.start, endDate: range.end },
    totalEvents,
    criticalAlerts,
    activeIncidents,
    failedLogins,
    suspiciousIps,
    openAlerts,
    resolvedAlerts,
  };
}

// ---------------------------------------------------------------------------
// Trends
// ---------------------------------------------------------------------------

export interface TrendPoint {
  bucket: Date;
  eventCount: number;
  alertCount: number;
  incidentCount: number;
  failedLoginCount: number;
}

export interface TrendsResult {
  range: { startDate: Date; endDate: Date };
  interval: DashboardInterval;
  points: TrendPoint[];
}

export async function getTrends(
  input: DateRangeInput,
  requestedInterval?: DashboardInterval,
): Promise<TrendsResult> {
  const range = resolveDateRange(input);
  const interval = resolveInterval(requestedInterval, range);
  assertBucketCountWithinLimit(range, interval);

  const [eventBuckets, alertBuckets, incidentBuckets] = await Promise.all([
    dashboardRepository.eventTrendBuckets(interval, range),
    dashboardRepository.alertTrendBuckets(interval, range),
    dashboardRepository.incidentTrendBuckets(interval, range),
  ]);

  const eventsByBucket = new Map(eventBuckets.map((row) => [row.bucket.getTime(), row]));
  const alertsByBucket = new Map(alertBuckets.map((row) => [row.bucket.getTime(), row]));
  const incidentsByBucket = new Map(incidentBuckets.map((row) => [row.bucket.getTime(), row]));

  // Zero-fill: every bucket in the requested range appears in the response
  // even if no table has a row for it, so a chart doesn't misrepresent a
  // quiet period as "no data" (a gap) versus "zero" (a real value).
  const points = generateBucketBoundaries(range, interval).map((bucket) => {
    const key = bucket.getTime();
    return {
      bucket,
      eventCount: eventsByBucket.get(key)?.eventCount ?? 0,
      failedLoginCount: eventsByBucket.get(key)?.failedLoginCount ?? 0,
      alertCount: alertsByBucket.get(key)?.alertCount ?? 0,
      incidentCount: incidentsByBucket.get(key)?.incidentCount ?? 0,
    };
  });

  return { range: { startDate: range.start, endDate: range.end }, interval, points };
}

// ---------------------------------------------------------------------------
// Severity distribution
// ---------------------------------------------------------------------------

export interface SeverityCount {
  severity: AlertSeverity;
  count: number;
}

export interface SeverityDistributionResult {
  range: { startDate: Date; endDate: Date };
  distribution: SeverityCount[];
}

/** Alert.severity, not SecurityEvent.severity — alerts represent detected
 *  security conditions; raw events don't (see docs/architecture.md).
 *  Zero-filled and returned in fixed LOW->CRITICAL order (SEVERITY_ORDER),
 *  never alphabetical or however the database happened to group them. */
export async function getSeverityDistribution(
  input: DateRangeInput,
): Promise<SeverityDistributionResult> {
  const range = resolveDateRange(input);
  const rows = await dashboardRepository.alertSeverityDistribution(range);
  const countBySeverity = new Map(rows.map((row) => [row.severity, row.count]));

  const distribution = SEVERITY_ORDER.map((severity) => ({
    severity,
    count: countBySeverity.get(severity) ?? 0,
  }));

  return { range: { startDate: range.start, endDate: range.end }, distribution };
}

// ---------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------

export interface TimelineEntry {
  timestamp: Date;
  type: string;
  severity: AlertSeverity;
  source: 'SecurityEvent' | 'Alert' | 'Incident';
  summary: string;
  referenceId: string;
}

export interface TimelineResult {
  range: { startDate: Date; endDate: Date };
  entries: TimelineEntry[];
}

function eventToTimelineEntry(event: SecurityEvent): TimelineEntry {
  return {
    timestamp: event.createdAt,
    type: event.type,
    severity: event.severity,
    source: 'SecurityEvent',
    summary: `${event.type} from ${event.sourceIp}`,
    referenceId: event.id,
  };
}

function alertToTimelineEntry(alert: Alert): TimelineEntry {
  return {
    timestamp: alert.createdAt,
    type: alert.ruleId,
    severity: alert.severity,
    source: 'Alert',
    summary: alert.title,
    referenceId: alert.id,
  };
}

function incidentToTimelineEntry(incident: Incident): TimelineEntry {
  return {
    timestamp: incident.createdAt,
    type: 'INCIDENT_CREATED',
    severity: incident.severity,
    source: 'Incident',
    summary: incident.title,
    referenceId: incident.id,
  };
}

/** Newest first (createdAt DESC, referenceId DESC as a deterministic
 *  tiebreak for equal timestamps). Fetches up to `limit` rows from each of
 *  SecurityEvent/Alert/Incident independently (see
 *  dashboardRepository.recentEventsForTimeline's doc comment for why that
 *  bound is provably sufficient), merges, re-sorts, and slices to `limit` —
 *  never more than 3x`limit` rows ever touch memory. No passwords, tokens,
 *  cookies, or raw error objects appear in any of the three DTO mappings
 *  above. */
export async function getTimeline(input: DateRangeInput, limit: number): Promise<TimelineResult> {
  const range = resolveDateRange(input);

  const [events, alerts, incidents] = await Promise.all([
    dashboardRepository.recentEventsForTimeline(range, limit),
    dashboardRepository.recentAlertsForTimeline(range, limit),
    dashboardRepository.recentIncidentsForTimeline(range, limit),
  ]);

  const merged = [
    ...events.map(eventToTimelineEntry),
    ...alerts.map(alertToTimelineEntry),
    ...incidents.map(incidentToTimelineEntry),
  ];

  merged.sort((a, b) => {
    const diff = b.timestamp.getTime() - a.timestamp.getTime();
    if (diff !== 0) return diff;
    return a.referenceId < b.referenceId ? 1 : a.referenceId > b.referenceId ? -1 : 0;
  });

  return { range: { startDate: range.start, endDate: range.end }, entries: merged.slice(0, limit) };
}

// ---------------------------------------------------------------------------
// Top sources
// ---------------------------------------------------------------------------

export interface TopSourceEntry {
  sourceIp: string;
  eventCount: number;
  failedLoginCount: number;
  alertCount: number;
}

export interface TopSourcesResult {
  range: { startDate: Date; endDate: Date };
  sources: TopSourceEntry[];
}

/** Top sources by total event volume within range, enriched with each
 *  source's failedLoginCount and alertCount — three bounded queries total
 *  (never one per source IP), merged here. Ordering is fixed by the first
 *  query (event count desc, sourceIp asc tiebreak) and preserved through
 *  the merge — the enrichment queries never reorder the result. */
export async function getTopSources(
  input: DateRangeInput,
  limit: number,
): Promise<TopSourcesResult> {
  const range = resolveDateRange(input);

  const topSources = await dashboardRepository.topSourcesByEventCount(range, limit);
  const sourceIps = topSources.map((row) => row.sourceIp);

  const [failedLoginRows, alertRows] = await Promise.all([
    dashboardRepository.failedLoginCountsForSourceIps(range, sourceIps),
    dashboardRepository.alertCountsForSourceIps(range, sourceIps),
  ]);
  const failedLoginsByIp = new Map(
    failedLoginRows.map((row) => [row.sourceIp, row.failedLoginCount]),
  );
  const alertsByIp = new Map(alertRows.map((row) => [row.sourceIp, row.alertCount]));

  const sources = topSources.map((row) => ({
    sourceIp: row.sourceIp,
    eventCount: row.eventCount,
    failedLoginCount: failedLoginsByIp.get(row.sourceIp) ?? 0,
    alertCount: alertsByIp.get(row.sourceIp) ?? 0,
  }));

  return { range: { startDate: range.start, endDate: range.end }, sources };
}
