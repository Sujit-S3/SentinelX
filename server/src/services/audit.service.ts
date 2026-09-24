import type { Prisma } from '@prisma/client';
import { prisma } from '../repositories/prismaClient';
import { logger } from '../utils/logger';

/** Stable action name strings — keep call sites from inventing ad-hoc ones. */
export const AuditAction = {
  REGISTERED: 'auth.registered',
  LOGIN_SUCCESS: 'auth.login.success',
  LOGIN_FAILURE: 'auth.login.failure',
  LOGOUT: 'auth.logout',
  REFRESH_ROTATED: 'auth.refresh.rotated',
  REFRESH_REUSE_DETECTED: 'auth.refresh.reuse_detected',
  ACCOUNT_LOCKED: 'auth.account.locked',

  // Phase 6 — Alert Management & Incident Response
  ALERT_STATUS_CHANGED: 'alert.status.changed',
  ALERT_ASSIGNED: 'alert.assigned',
  ALERT_UNASSIGNED: 'alert.unassigned',
  ALERT_PROMOTED_TO_INCIDENT: 'alert.promoted_to_incident',
  INCIDENT_CREATED: 'incident.created',
  INCIDENT_STATUS_CHANGED: 'incident.status.changed',
  INCIDENT_ASSIGNED: 'incident.assigned',
  INCIDENT_UNASSIGNED: 'incident.unassigned',
  INCIDENT_NOTE_ADDED: 'incident.note.added',
  INCIDENT_ALERT_ATTACHED: 'incident.alert.attached',
} as const;

export type AuditActionName = (typeof AuditAction)[keyof typeof AuditAction];

export interface RecordAuditLogInput {
  actorId: string | null;
  action: AuditActionName;
  resourceType: string;
  resourceId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Prisma.InputJsonObject;
}

/**
 * Best-effort: a failure here is logged but never thrown, so an audit-log
 * write can't turn into a denial-of-service for the actual security action
 * (login, revocation, ...) it's recording, which has already happened by
 * the time this is called.
 */
export async function recordAuditLog(input: RecordAuditLogInput): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        actorId: input.actorId,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId ?? null,
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        metadata: input.metadata ?? {},
      },
    });
  } catch (err) {
    logger.error({ err, action: input.action }, 'Failed to write audit log');
  }
}
