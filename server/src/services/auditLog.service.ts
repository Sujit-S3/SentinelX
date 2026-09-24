import type { Prisma } from '@prisma/client';
import {
  auditLogRepository,
  type AuditActorSummary,
  type AuditLogFilters,
  type AuditLogWithActor,
} from '../repositories/auditLog.repository';

/**
 * The single controlled shape an AuditLog row is ever returned in.
 * Admin-only access is enforced entirely at the route layer
 * (`requireAuth` + `requireRole('ADMIN')`) — there is no per-record or
 * per-filter nuance here the way there is for e.g. incident status
 * transitions, so duplicating a role check in this service would be pure
 * repetition of what the middleware already guarantees, not defense in
 * depth. Metadata is returned as-is: it is part of the investigation
 * record, and every existing audit writer was reviewed (see
 * docs/architecture.md's "Audit Log Query API") to confirm it never
 * contains a password, token, cookie, Authorization header, or secret —
 * this endpoint doesn't need to (and must not, per the brief) silently
 * redact legitimate investigation data on top of that.
 */
export interface SafeAuditLog {
  id: string;
  actor: AuditActorSummary | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  metadata: Prisma.JsonValue;
  createdAt: Date;
}

function toSafeAuditLog(log: AuditLogWithActor): SafeAuditLog {
  return {
    id: log.id,
    actor: log.actor,
    action: log.action,
    resourceType: log.resourceType,
    resourceId: log.resourceId,
    metadata: log.metadata,
    createdAt: log.createdAt,
  };
}

export interface ListAuditLogsResult {
  logs: SafeAuditLog[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export async function listAuditLogs(
  filters: AuditLogFilters,
  page: number,
  limit: number,
): Promise<ListAuditLogsResult> {
  const { logs, total } = await auditLogRepository.list({
    filters,
    skip: (page - 1) * limit,
    take: limit,
  });
  return {
    logs: logs.map(toSafeAuditLog),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}
