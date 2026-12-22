import type { Alert, AlertSeverity, AlertStatus } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { config } from '../config';
import { classifySeverity } from '../detection/severityClassifier';
import { RULE_IDS } from '../detection/ruleIds';
import type { DetectionFinding } from '../detection/types';
import {
  alertRepository,
  type AlertFilters,
  type AlertWithAssignee,
  type AlertWithRelations,
  type AssigneeSummary,
} from '../repositories/alert.repository';
import { incidentRepository } from '../repositories/incident.repository';
import { userRepository } from '../repositories/user.repository';
import { AuditAction, recordAuditLog } from './audit.service';
import { toSafeSecurityEvent, type SafeSecurityEvent } from './securityEvent.service';
import type { AuthenticatedUser, RequestContext } from '../types/auth';
import {
  ConflictError,
  InvalidStateTransitionError,
  NotFoundError,
  ValidationError,
} from '../utils/errors';
import { logger } from '../utils/logger';

const ALERT_TITLES: Record<string, string> = {
  [RULE_IDS.BRUTE_FORCE_LOGIN]: 'Brute-force login attempts detected',
  [RULE_IDS.SUSPICIOUS_LOGIN]: 'Suspicious login detected',
  [RULE_IDS.IMPOSSIBLE_TRAVEL]: 'Impossible travel between logins detected',
  [RULE_IDS.IP_REPUTATION]: 'Traffic from a known-malicious IP detected',
  [RULE_IDS.DOMAIN_REPUTATION]: 'Traffic involving a known-malicious domain detected',
  [RULE_IDS.ANOMALOUS_ACTIVITY]: 'Anomalous activity volume detected',
};

export function buildAlertTitle(ruleId: string): string {
  return ALERT_TITLES[ruleId] ?? `Detection rule ${ruleId} triggered`;
}

/**
 * Floors `date` to the start of its `bucketMinutes`-wide window — e.g. with
 * a 60-minute bucket, 14:37 and 14:02 both floor to 14:00. Findings for the
 * same rule+dimension within the same bucket collapse into one alert.
 * Epoch-aligned (not calendar-aligned) — simple, deterministic, and matches
 * the anomaly detector's own bucketing approach.
 */
export function computeTimeBucket(date: Date, bucketMinutes: number): Date {
  const bucketMs = bucketMinutes * 60_000;
  return new Date(Math.floor(date.getTime() / bucketMs) * bucketMs);
}

export function buildDedupeKey(ruleId: string, dimensions: string[], bucketStart: Date): string {
  return [ruleId, ...dimensions, bucketStart.toISOString()].join(':');
}

export interface CreateAlertResult {
  created: boolean;
  alertId: string;
}

/**
 * Creates an Alert (+ AlertEvent evidence links) from a detector's finding,
 * enforcing deduplication via the Alert.dedupeKey unique constraint — a
 * P2002 on that constraint means an equivalent alert already exists for
 * this rule+dimension+time-bucket. The database's unique constraint is the
 * sole authority here, not an application-level check-then-act race: two
 * concurrent callers computing the same dedupeKey will have exactly one
 * INSERT succeed (Postgres serializes the conflicting concurrent inserts —
 * the loser's P2002 is only raised once the winner's transaction has
 * actually committed, so the lookup below is guaranteed to find it).
 *
 * On a dedupe hit, the new finding's triggering event(s) are still
 * associated with the existing alert (attachEvents, itself idempotent) —
 * the dedupe key prevents a second *alert*, not a lost evidence trail. The
 * existing alert's severity/ruleId/createdAt are never touched: a later,
 * possibly lower-confidence duplicate finding must never downgrade (or
 * silently upgrade) an already-classified alert. See docs/architecture.md's
 * "Alert Deduplication & Evidence Association" for the full policy.
 */
export async function createAlertFromFinding(
  finding: DetectionFinding,
): Promise<CreateAlertResult> {
  const severity = classifySeverity(finding);
  const bucketStart = computeTimeBucket(new Date(), config.detection.dedupeBucketMinutes);
  const dedupeKey = buildDedupeKey(finding.ruleId, finding.dedupeDimensions, bucketStart);

  try {
    const alert = await alertRepository.createWithEvents(
      {
        title: buildAlertTitle(finding.ruleId),
        description: finding.reason,
        severity,
        ruleId: finding.ruleId,
        dedupeKey,
        sourceIp: finding.subject.sourceIp ?? null,
        metadata: finding.evidence,
      },
      finding.triggeringEventIds,
    );
    logger.info({ alertId: alert.id, ruleId: finding.ruleId, severity }, 'Alert created');
    return { created: true, alertId: alert.id };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return associateWithExistingAlert(finding, dedupeKey, err);
    }
    throw err;
  }
}

async function associateWithExistingAlert(
  finding: DetectionFinding,
  dedupeKey: string,
  originalError: Prisma.PrismaClientKnownRequestError,
): Promise<CreateAlertResult> {
  const existing = await alertRepository.findByDedupeKey(dedupeKey);
  if (!existing) {
    // Extremely unlikely: the row we just collided with would have to be
    // deleted between the failed insert and this lookup, and nothing in
    // this codebase deletes Alerts. Nothing sensible to attach evidence
    // to — surface the original constraint violation rather than
    // fabricating a result.
    throw originalError;
  }

  await alertRepository.attachEvents(existing.id, finding.triggeringEventIds);
  logger.info(
    {
      alertId: existing.id,
      ruleId: finding.ruleId,
      dedupeKey,
      eventIds: finding.triggeringEventIds,
      originalSeverity: existing.severity,
    },
    'Existing alert reused; new triggering event(s) associated',
  );
  return { created: false, alertId: existing.id };
}

// ---------------------------------------------------------------------------
// Alert management (Phase 6 — search, detail, status transitions,
// assignment, promotion). createAlertFromFinding above is the detection
// engine's write path; everything below is the analyst-facing one.
// ---------------------------------------------------------------------------

/**
 * Legal AlertStatus transitions. RESOLVED and FALSE_POSITIVE are terminal
 * by design: a recurring pattern produces a *new* Alert row (Phase 5's
 * time-bucketed dedupeKey already does this), so there is no "reopen" use
 * case to support, and no admin override exists — see docs/architecture.md's
 * "Alert Management & Incident Response" for the full rationale. Both
 * ADMIN and ANALYST may perform every legal transition (VIEWER: none) —
 * enforced at the route layer (requireRole), not repeated per-transition
 * here.
 */
const ALERT_TRANSITIONS: Record<AlertStatus, readonly AlertStatus[]> = {
  OPEN: ['ACKNOWLEDGED', 'RESOLVED', 'FALSE_POSITIVE'],
  ACKNOWLEDGED: ['OPEN', 'RESOLVED', 'FALSE_POSITIVE'],
  RESOLVED: [],
  FALSE_POSITIVE: [],
};

export function isLegalAlertTransition(from: AlertStatus, to: AlertStatus): boolean {
  return ALERT_TRANSITIONS[from].includes(to);
}

/** Only ever stamped for the specific status named "resolved" — not
 *  FALSE_POSITIVE, which is a meaningfully different outcome (never
 *  actually resolved; determined not to be a real issue) that this single
 *  timestamp field was never meant to represent. `undefined` tells Prisma
 *  "leave the column untouched." */
function computeAlertResolvedAt(newStatus: AlertStatus): Date | undefined {
  return newStatus === 'RESOLVED' ? new Date() : undefined;
}

/** The single controlled shape an Alert is ever returned in — no route
 *  serializes a raw Prisma row. Never includes the assignee's role or any
 *  other User field beyond the minimal id/name/email summary. */
export interface SafeAlert {
  id: string;
  title: string;
  description: string;
  severity: AlertSeverity;
  status: AlertStatus;
  ruleId: string;
  sourceIp: string | null;
  assignedTo: AssigneeSummary | null;
  createdAt: Date;
  updatedAt: Date;
  resolvedAt: Date | null;
}

export interface AlertDetail extends SafeAlert {
  metadata: Prisma.JsonValue;
  events: SafeSecurityEvent[];
  incident: { id: string; title: string; status: string } | null;
}

function toSafeAlert(alert: AlertWithAssignee | Alert): SafeAlert {
  return {
    id: alert.id,
    title: alert.title,
    description: alert.description,
    severity: alert.severity,
    status: alert.status,
    ruleId: alert.ruleId,
    sourceIp: alert.sourceIp,
    assignedTo: 'assignedTo' in alert ? alert.assignedTo : null,
    createdAt: alert.createdAt,
    updatedAt: alert.updatedAt,
    resolvedAt: alert.resolvedAt,
  };
}

function toAlertDetail(alert: AlertWithRelations): AlertDetail {
  const incidentLink = alert.incidents[0];
  return {
    ...toSafeAlert(alert),
    metadata: alert.metadata,
    events: alert.events.map((link) => toSafeSecurityEvent(link.event)),
    incident: incidentLink
      ? {
          id: incidentLink.incident.id,
          title: incidentLink.incident.title,
          status: incidentLink.incident.status,
        }
      : null,
  };
}

export interface ListAlertsResult {
  alerts: SafeAlert[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export async function listAlerts(
  filters: AlertFilters,
  page: number,
  limit: number,
): Promise<ListAlertsResult> {
  const { alerts, total } = await alertRepository.list({
    filters,
    skip: (page - 1) * limit,
    take: limit,
  });
  return {
    alerts: alerts.map(toSafeAlert),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}

export async function getAlertById(id: string): Promise<AlertDetail> {
  const alert = await alertRepository.findByIdWithRelations(id);
  if (!alert) throw new NotFoundError('Alert not found');
  return toAlertDetail(alert);
}

/**
 * Validates the transition against ALERT_TRANSITIONS, then performs a
 * conditional UPDATE (`WHERE id AND status = <the status we just read>`) —
 * never a blind write. If another request changed the status in between
 * (the UPDATE matches zero rows), this throws a ConflictError instead of
 * silently overwriting whatever that other request decided — see
 * alertRepository.updateStatusConditional's doc comment for exactly why
 * this is safe under concurrent analyst actions.
 */
export async function changeAlertStatus(
  alertId: string,
  requestedStatus: AlertStatus,
  actor: AuthenticatedUser,
  context: RequestContext,
): Promise<SafeAlert> {
  const alert = await alertRepository.findById(alertId);
  if (!alert) throw new NotFoundError('Alert not found');

  if (!isLegalAlertTransition(alert.status, requestedStatus)) {
    throw new InvalidStateTransitionError(
      `Cannot transition alert from ${alert.status} to ${requestedStatus}`,
    );
  }

  const updatedCount = await alertRepository.updateStatusConditional(
    alertId,
    alert.status,
    requestedStatus,
    computeAlertResolvedAt(requestedStatus),
  );
  if (updatedCount === 0) {
    throw new ConflictError('Alert status was changed by another action — refresh and retry');
  }

  await recordAuditLog({
    actorId: actor.id,
    action: AuditAction.ALERT_STATUS_CHANGED,
    resourceType: 'Alert',
    resourceId: alertId,
    ipAddress: context.ipAddress,
    userAgent: context.userAgent,
    metadata: { previousStatus: alert.status, newStatus: requestedStatus },
  });

  const updated = await alertRepository.findById(alertId);
  return toSafeAlert(updated as Alert);
}

/**
 * `userId: null` unassigns. A non-null target is verified to reference a
 * real, active, non-VIEWER user — the client's own claim about who they
 * are is never trusted for this (the target user's actual role is read
 * fresh from the database every time, not cached or inferred).
 */
export async function assignAlert(
  alertId: string,
  userId: string | null,
  actor: AuthenticatedUser,
  context: RequestContext,
): Promise<SafeAlert> {
  const alert = await alertRepository.findById(alertId);
  if (!alert) throw new NotFoundError('Alert not found');

  if (userId !== null) {
    const target = await userRepository.findById(userId);
    if (!target) throw new ValidationError('Assignee does not reference an existing user');
    if (!target.isActive) throw new ValidationError('Cannot assign an alert to an inactive user');
    if (target.role === 'VIEWER') throw new ValidationError('Cannot assign an alert to a VIEWER');
  }

  await alertRepository.updateAssignee(alertId, userId);

  await recordAuditLog({
    actorId: actor.id,
    action: userId ? AuditAction.ALERT_ASSIGNED : AuditAction.ALERT_UNASSIGNED,
    resourceType: 'Alert',
    resourceId: alertId,
    ipAddress: context.ipAddress,
    userAgent: context.userAgent,
    metadata: { previousAssigneeId: alert.assignedToId, newAssigneeId: userId },
  });

  const updated = await alertRepository.findById(alertId);
  return toSafeAlert(updated as Alert);
}

export interface PromoteAlertResult {
  incidentId: string;
  incidentCreated: boolean;
}

/**
 * Idempotent: an already-promoted alert returns its existing incident
 * rather than creating a duplicate. Race-safe under concurrent promotion
 * requests via the same P2002-as-authority pattern used for Alert
 * .dedupeKey in createAlertFromFinding above — see incidentRepository
 * .createWithAlert's doc comment and docs/architecture.md's "Alert
 * Management & Incident Response" for the full concurrency argument.
 *
 * Rejected outright for an alert already in a terminal status (RESOLVED /
 * FALSE_POSITIVE) — opening a full incident investigation for something
 * already marked resolved or not-real doesn't make sense. On success, an
 * OPEN alert is auto-acknowledged (through the real state-machine
 * function, not a side-channel write) since promoting it is itself strong
 * evidence someone has looked at it; this is one-directional and
 * one-time — nothing about incident status ever mutates alert status
 * again afterward, and nothing here recurses.
 */
export async function promoteAlertToIncident(
  alertId: string,
  actor: AuthenticatedUser,
  context: RequestContext,
): Promise<PromoteAlertResult> {
  const alert = await alertRepository.findById(alertId);
  if (!alert) throw new NotFoundError('Alert not found');

  if (alert.status === 'RESOLVED' || alert.status === 'FALSE_POSITIVE') {
    throw new InvalidStateTransitionError(
      `Cannot promote an alert with status ${alert.status} to an incident`,
    );
  }

  const existingLink = await incidentRepository.findByAlertId(alertId);
  if (existingLink) {
    await auditPromotion(alertId, existingLink.incidentId, actor, context);
    await maybeAcknowledgeAlert(alert, actor, context);
    return { incidentId: existingLink.incidentId, incidentCreated: false };
  }

  try {
    const incident = await incidentRepository.createWithAlert(
      {
        title: alert.title,
        description: alert.description,
        severity: alert.severity,
        createdById: actor.id,
      },
      alertId,
    );

    await recordAuditLog({
      actorId: actor.id,
      action: AuditAction.INCIDENT_CREATED,
      resourceType: 'Incident',
      resourceId: incident.id,
      ipAddress: context.ipAddress,
      userAgent: context.userAgent,
      metadata: { fromAlertId: alertId },
    });
    await auditPromotion(alertId, incident.id, actor, context);
    await maybeAcknowledgeAlert(alert, actor, context);
    return { incidentId: incident.id, incidentCreated: true };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      // Lost the race: another concurrent promotion of the same alert
      // committed first. Its IncidentAlert row (alertId is its primary
      // key as of Phase 6) is now guaranteed visible — same "P2002 only
      // raised after the winner committed" Postgres guarantee documented
      // on createAlertFromFinding above.
      const winner = await incidentRepository.findByAlertId(alertId);
      if (!winner) throw err; // defensive; should not happen
      await auditPromotion(alertId, winner.incidentId, actor, context);
      await maybeAcknowledgeAlert(alert, actor, context);
      return { incidentId: winner.incidentId, incidentCreated: false };
    }
    throw err;
  }
}

/**
 * Two audit rows for what is conceptually one event, deliberately: an
 * alert-perspective row and an incident-perspective row. AuditLog is
 * indexed on [resourceType, resourceId] — "this alert's history" and
 * "this incident's history" are two different queries, and each needs its
 * own row with its own resourceId to show up in the right one.
 */
async function auditPromotion(
  alertId: string,
  incidentId: string,
  actor: AuthenticatedUser,
  context: RequestContext,
): Promise<void> {
  await recordAuditLog({
    actorId: actor.id,
    action: AuditAction.ALERT_PROMOTED_TO_INCIDENT,
    resourceType: 'Alert',
    resourceId: alertId,
    ipAddress: context.ipAddress,
    userAgent: context.userAgent,
    metadata: { incidentId },
  });
  await recordAuditLog({
    actorId: actor.id,
    action: AuditAction.INCIDENT_ALERT_ATTACHED,
    resourceType: 'Incident',
    resourceId: incidentId,
    ipAddress: context.ipAddress,
    userAgent: context.userAgent,
    metadata: { alertId },
  });
}

async function maybeAcknowledgeAlert(
  alert: Alert,
  actor: AuthenticatedUser,
  context: RequestContext,
): Promise<void> {
  if (alert.status !== 'OPEN') return;
  const updatedCount = await alertRepository.updateStatusConditional(
    alert.id,
    'OPEN',
    'ACKNOWLEDGED',
  );
  if (updatedCount === 0) return; // lost a race to another status change — fine, not this function's job to retry
  await recordAuditLog({
    actorId: actor.id,
    action: AuditAction.ALERT_STATUS_CHANGED,
    resourceType: 'Alert',
    resourceId: alert.id,
    ipAddress: context.ipAddress,
    userAgent: context.userAgent,
    metadata: { previousStatus: 'OPEN', newStatus: 'ACKNOWLEDGED', reason: 'auto_on_promotion' },
  });
}
