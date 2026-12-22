import type {
  AlertSeverity,
  DetectionDispatch,
  EventType,
  Prisma,
  SecurityEvent,
} from '@prisma/client';
import { prisma } from './prismaClient';

/** What `create` actually returns — the event plus the durable dispatch
 *  record created atomically alongside it (see the nested write below and
 *  docs/architecture.md's "Detection Reliability & Dispatch"). Callers use
 *  `detectionDispatch` to attempt an immediate, best-effort enqueue without
 *  a second round-trip to look the row back up. */
export type SecurityEventWithDispatch = SecurityEvent & { detectionDispatch: DetectionDispatch };

export interface CreateSecurityEventInput {
  type: EventType;
  /** Authoritative — see docs/architecture.md's Security Event Severity
   *  Trust Model. Callers of this repository are trusted by construction
   *  (services/securityEvent.service.ts is the only caller, and it never
   *  forwards a client-supplied value here — see createEvent). */
  severity: AlertSeverity;
  /** Provisional, non-authoritative; whatever a manual API caller claimed,
   *  preserved for audit. Null for every internally generated event. */
  sourceReportedSeverity?: AlertSeverity | null;
  sourceIp: string;
  userId?: string | null;
  userAgent?: string | null;
  metadata?: Prisma.InputJsonObject;
}

export interface SecurityEventFilters {
  type?: EventType;
  /** Filters the authoritative `severity` column only — see
   *  validators/securityEvent.validators.ts's listEventsQuerySchema. */
  severity?: AlertSeverity;
  sourceIp?: string;
  userId?: string;
  startDate?: Date;
  endDate?: Date;
}

export interface ListSecurityEventsOptions {
  filters: SecurityEventFilters;
  skip: number;
  take: number;
}

/** Builds the Prisma `where` clause from validated filters only — every
 *  field here was already type/format-checked by validators/securityEvent
 *  .validators.ts before reaching the repository. No raw SQL, no string
 *  concatenation; Prisma parameterizes all of this. */
function buildWhere(filters: SecurityEventFilters): Prisma.SecurityEventWhereInput {
  const where: Prisma.SecurityEventWhereInput = {};
  if (filters.type) where.type = filters.type;
  if (filters.severity) where.severity = filters.severity;
  if (filters.sourceIp) where.sourceIp = filters.sourceIp;
  if (filters.userId) where.userId = filters.userId;
  if (filters.startDate || filters.endDate) {
    where.createdAt = {
      ...(filters.startDate ? { gte: filters.startDate } : {}),
      ...(filters.endDate ? { lte: filters.endDate } : {}),
    };
  }
  return where;
}

/** Filters detection queries by IP and/or user — at least one is expected
 *  to be set by callers, but this type doesn't enforce that itself. */
export interface EventDimension {
  sourceIp?: string;
  userId?: string;
}

function buildDimensionWhere(dimension: EventDimension): Prisma.SecurityEventWhereInput {
  return {
    ...(dimension.sourceIp ? { sourceIp: dimension.sourceIp } : {}),
    ...(dimension.userId ? { userId: dimension.userId } : {}),
  };
}

export const securityEventRepository = {
  /** Creates the SecurityEvent and its DetectionDispatch outbox row in one
   *  atomic nested write (a single Prisma `create` with a nested
   *  `detectionDispatch.create` is transactional by construction — either
   *  both rows exist or neither does). This is the transactional guarantee
   *  Issue 1 of the Phase 5 reliability remediation requires: the durable
   *  intent to run detection can never be lost to a Redis/BullMQ outage,
   *  because it never depended on Redis/BullMQ being reachable at
   *  creation time in the first place. */
  async create(data: CreateSecurityEventInput): Promise<SecurityEventWithDispatch> {
    const event = await prisma.securityEvent.create({
      data: { ...data, detectionDispatch: { create: {} } },
      include: { detectionDispatch: true },
    });
    // Prisma's static return type marks the included relation nullable
    // (it's an optional relation at the schema level) even though this
    // specific call always creates it in the same nested write — assert
    // the invariant explicitly rather than silently casting past it, so a
    // future change that breaks it fails loudly here instead of as a
    // confusing null-dereference downstream.
    if (!event.detectionDispatch) {
      throw new Error(
        'SecurityEvent created without its DetectionDispatch row — nested write invariant violated',
      );
    }
    return { ...event, detectionDispatch: event.detectionDispatch };
  },

  findById(id: string): Promise<SecurityEvent | null> {
    return prisma.securityEvent.findUnique({ where: { id } });
  },

  async list(
    options: ListSecurityEventsOptions,
  ): Promise<{ events: SecurityEvent[]; total: number }> {
    const where = buildWhere(options.filters);
    // Fixed, non-negotiable order — no client-controlled ORDER BY (see
    // docs/architecture.md's Sorting policy). Matches the type/severity/
    // sourceIp/userId + createdAt indexes: every filtered query still
    // sorts on createdAt, which each of those composite indexes already
    // covers as its trailing column.
    const [events, total] = await Promise.all([
      prisma.securityEvent.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: options.skip,
        take: options.take,
      }),
      prisma.securityEvent.count({ where }),
    ]);
    return { events, total };
  },

  /** Bounded, indexed count — used by the brute-force detector for both its
   *  per-IP and per-account dimensions. Uses the existing [sourceIp,
   *  createdAt] / [userId, createdAt] indexes; `type` is a residual filter
   *  on top, which is fine given a single IP/user's own event volume in the
   *  window is inherently bounded. */
  countSince(type: EventType, dimension: EventDimension, since: Date): Promise<number> {
    return prisma.securityEvent.count({
      where: { type, createdAt: { gte: since }, ...buildDimensionWhere(dimension) },
    });
  },

  /** The most recent event of `type` for this user strictly before `before`,
   *  excluding `excludeEventId` itself (defensive against a millisecond
   *  timestamp tie with the triggering event). Used by the impossible-travel
   *  and suspicious-login detectors to find "the prior login." */
  findMostRecentByTypeAndUser(
    type: EventType,
    userId: string,
    before: Date,
    excludeEventId: string,
  ): Promise<SecurityEvent | null> {
    return prisma.securityEvent.findFirst({
      where: { type, userId, createdAt: { lt: before }, id: { not: excludeEventId } },
      orderBy: { createdAt: 'desc' },
    });
  },

  /** Distinct source IPs this user has produced `type` events from since
   *  `since`, bounded by `limit`. Used by the suspicious-login detector's
   *  "is this a new IP for this user" check — bounded lookback window, not
   *  the user's entire history (see docs/architecture.md). */
  async findDistinctSourceIpsSince(
    type: EventType,
    userId: string,
    since: Date,
    limit: number,
  ): Promise<string[]> {
    const rows = await prisma.securityEvent.findMany({
      where: { userId, type, createdAt: { gte: since } },
      select: { sourceIp: true },
      distinct: ['sourceIp'],
      take: limit,
    });
    return rows.map((row) => row.sourceIp);
  },

  /** Just the timestamps of `type` events matching `dimension` since
   *  `since`, bounded by `limit`. Used by the anomaly detector to bucket
   *  counts per hour in application code rather than a raw-SQL date_trunc
   *  aggregate — deliberately avoids raw SQL (see detection/detectors/
   *  anomaly.detector.ts), at the cost of a narrow extra SELECT.
   *
   *  Ordered newest-first: if `limit` is ever actually hit (a pathological
   *  flood — the time window already bounds the normal case), truncation
   *  should drop the *oldest* baseline hours, never the most recent data
   *  that includes the triggering event's own bucket. */
  async findCreatedAtsSince(
    type: EventType,
    dimension: EventDimension,
    since: Date,
    limit: number,
  ): Promise<Date[]> {
    const rows = await prisma.securityEvent.findMany({
      where: { type, createdAt: { gte: since }, ...buildDimensionWhere(dimension) },
      select: { createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map((row) => row.createdAt);
  },
};
