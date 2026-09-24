import type { AlertSeverity, EventType, Prisma, SecurityEvent } from '@prisma/client';
import { dispatchImmediately } from '../jobs/detectionDispatcher';
import {
  securityEventRepository,
  type SecurityEventFilters,
} from '../repositories/securityEvent.repository';
import { userRepository } from '../repositories/user.repository';
import { logger } from '../utils/logger';
import { NotFoundError, ValidationError } from '../utils/errors';

export interface RecordSecurityEventInput {
  type: EventType;
  /** Optional — defaults to LOW, matching the column default. Auth flows
   *  that represent a real elevated signal (lockout, token-reuse) pass an
   *  explicit severity; routine success/failure events don't need to. */
  severity?: AlertSeverity;
  sourceIp: string;
  userId?: string | null;
  userAgent?: string | null;
  metadata?: Prisma.InputJsonObject;
}

/**
 * Best-effort: a failure here is logged but never thrown, so recording a
 * security event can't turn into a denial-of-service for the actual
 * action (login, token rotation, ...) it's describing, which has already
 * happened by the time this is called. Used by internal/system flows
 * (auth.service.ts); the API-facing equivalent is createEvent below,
 * which throws on failure since for that caller *creating the event* is
 * the entire point of the request.
 */
export async function recordSecurityEvent(input: RecordSecurityEventInput): Promise<void> {
  try {
    // create() persists the event AND a durable DetectionDispatch row in
    // one atomic transaction (see securityEventRepository.create) — the
    // event is never left without an associated intent to detect, even if
    // the dispatchImmediately call below fails.
    const event = await securityEventRepository.create({
      type: input.type,
      severity: input.severity ?? 'LOW',
      sourceIp: input.sourceIp,
      userId: input.userId ?? null,
      userAgent: input.userAgent ?? null,
      metadata: input.metadata,
    });
    logger.info(
      { eventId: event.id, dispatchId: event.detectionDispatch.id, type: input.type },
      'Detection dispatch created',
    );
    // Best-effort fast path only — never throws (see dispatchImmediately).
    // Durability comes from the DetectionDispatch row already having been
    // committed above, which the recovery dispatcher will pick up
    // regardless of whether this call succeeds.
    await dispatchImmediately(event.detectionDispatch);
  } catch (err) {
    logger.error({ err, type: input.type }, 'Failed to record security event');
  }
}

/** The only shape a SecurityEvent is ever returned in from a service
 *  function — a single controlled point, even though (unlike User) there's
 *  no field here that needs stripping. Exposes both severity fields so a
 *  caller can never mistake one for the other — see docs/architecture.md's
 *  "Security Event Severity Trust Model". */
export interface SafeSecurityEvent {
  id: string;
  type: EventType;
  /** Authoritative. Set only by trusted internal callers. */
  severity: AlertSeverity;
  /** Provisional/non-authoritative — what a manual caller claimed, if
   *  anything. Always null for internally generated events. */
  sourceReportedSeverity: AlertSeverity | null;
  sourceIp: string;
  userId: string | null;
  metadata: Prisma.JsonValue;
  userAgent: string | null;
  geoCountry: string | null;
  geoCity: string | null;
  createdAt: Date;
}

/** Exported so alert.service.ts / incident.service.ts (Phase 6) can reuse
 *  the exact same controlled shape when embedding an alert's/incident's
 *  triggering events in their own detail responses, rather than
 *  duplicating this mapping. */
export function toSafeSecurityEvent(event: SecurityEvent): SafeSecurityEvent {
  return {
    id: event.id,
    type: event.type,
    severity: event.severity,
    sourceReportedSeverity: event.sourceReportedSeverity,
    sourceIp: event.sourceIp,
    userId: event.userId,
    metadata: event.metadata,
    userAgent: event.userAgent,
    geoCountry: event.geoCountry,
    geoCity: event.geoCity,
    createdAt: event.createdAt,
  };
}

export interface CreateEventInput {
  type: EventType;
  /** Provisional only — never becomes the authoritative `severity`. See
   *  the trust-boundary note on createEvent below. */
  sourceReportedSeverity?: AlertSeverity;
  sourceIp: string;
  userId?: string;
  userAgent?: string | null;
  metadata?: Prisma.InputJsonObject;
}

/**
 * The API-ingestion path (POST /api/events) — throws on failure, unlike
 * recordSecurityEvent above, because for this caller the create *is* the
 * request; swallowing a failure here would mean returning 201 for an
 * event that was never actually stored.
 *
 * Severity trust boundary: this function is reachable from an HTTP
 * request made by an authenticated ADMIN/ANALYST *human*, not the
 * detection engine — RBAC authorizes the call, but it does not make the
 * caller a trusted source of security classification. The authoritative
 * `severity` is therefore always LOW here (unclassified, pending real
 * analysis — never anything the request body influences); an optional
 * `sourceReportedSeverity` claim is stored alongside it, clearly
 * separate, for audit. Only recordSecurityEvent (called exclusively from
 * trusted internal code — auth flows today, the Phase 5 detection engine
 * later) may set the authoritative severity directly.
 *
 * userId is deliberately client-suppliable (see docs/architecture.md's
 * ingestion policy: it names *who the event is about*, not the caller —
 * an analyst reporting on a different user's activity is the normal case,
 * not an edge case) but is verified to reference a real user first, so a
 * garbage id fails with a clear 400 instead of a raw FK-constraint error.
 */
export async function createEvent(input: CreateEventInput): Promise<SafeSecurityEvent> {
  if (input.userId) {
    const user = await userRepository.findById(input.userId);
    if (!user) {
      throw new ValidationError('userId does not reference an existing user');
    }
  }

  // create() persists the event AND a durable DetectionDispatch row
  // atomically — see securityEventRepository.create and recordSecurityEvent
  // above for the full reasoning.
  const event = await securityEventRepository.create({
    type: input.type,
    severity: 'LOW',
    sourceReportedSeverity: input.sourceReportedSeverity ?? null,
    sourceIp: input.sourceIp,
    userId: input.userId ?? null,
    userAgent: input.userAgent ?? null,
    metadata: input.metadata,
  });
  logger.info(
    { eventId: event.id, dispatchId: event.detectionDispatch.id, type: input.type },
    'Detection dispatch created',
  );

  // Best-effort fast path only (see dispatchImmediately) — never turns a
  // successfully stored event into a failed request just because Redis is
  // down; the recovery dispatcher guarantees eventual processing either way.
  await dispatchImmediately(event.detectionDispatch);

  return toSafeSecurityEvent(event);
}

export interface ListEventsResult {
  events: SafeSecurityEvent[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export async function listEvents(
  filters: SecurityEventFilters,
  page: number,
  limit: number,
): Promise<ListEventsResult> {
  const { events, total } = await securityEventRepository.list({
    filters,
    skip: (page - 1) * limit,
    take: limit,
  });
  return {
    events: events.map(toSafeSecurityEvent),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}

export async function getEventById(id: string): Promise<SafeSecurityEvent> {
  const event = await securityEventRepository.findById(id);
  if (!event) {
    throw new NotFoundError('Security event not found');
  }
  return toSafeSecurityEvent(event);
}
