import type { AuditLog, Prisma } from '@prisma/client';
import { prisma } from './prismaClient';

/** A minimal, safe actor summary — never passwordHash, isActive,
 *  failedLoginCount, lockedUntil, or any other User field beyond what an
 *  ADMIN investigating the audit trail needs. `role` is included here
 *  (unlike Alert/Incident assignee summaries) because this endpoint is
 *  itself ADMIN-only — "was this action performed by an ADMIN or an
 *  ANALYST" is genuine investigative context, not an extra disclosure to
 *  a lower-trust viewer. */
const ACTOR_SELECT = {
  select: { id: true, email: true, name: true, role: true },
} satisfies { select: Prisma.UserSelect };

export type AuditActorSummary = { id: string; email: string; name: string; role: string };

export type AuditLogWithActor = AuditLog & { actor: AuditActorSummary | null };

export interface AuditLogFilters {
  action?: string;
  resourceType?: string;
  resourceId?: string;
  actorId?: string;
  startDate?: Date;
  endDate?: Date;
}

export interface ListAuditLogsOptions {
  filters: AuditLogFilters;
  skip: number;
  take: number;
}

/** Builds the Prisma `where` clause from validated filters only — every
 *  field here was already type/format-checked by
 *  validators/auditLog.validators.ts before reaching the repository. No
 *  raw SQL, no string concatenation; Prisma parameterizes all of this. */
function buildAuditLogWhere(filters: AuditLogFilters): Prisma.AuditLogWhereInput {
  const where: Prisma.AuditLogWhereInput = {};
  if (filters.action) where.action = filters.action;
  if (filters.resourceType) where.resourceType = filters.resourceType;
  if (filters.resourceId) where.resourceId = filters.resourceId;
  if (filters.actorId) where.actorId = filters.actorId;
  if (filters.startDate || filters.endDate) {
    where.createdAt = {
      ...(filters.startDate ? { gte: filters.startDate } : {}),
      ...(filters.endDate ? { lte: filters.endDate } : {}),
    };
  }
  return where;
}

export const auditLogRepository = {
  /** Bounded, filtered search — always sorted createdAt DESC (see
   *  buildAuditLogWhere; no client-controlled sort field exists at any
   *  layer above this). Includes a minimal actor summary so the list view
   *  never needs a second per-row lookup (avoids N+1). */
  async list(options: ListAuditLogsOptions): Promise<{ logs: AuditLogWithActor[]; total: number }> {
    const where = buildAuditLogWhere(options.filters);
    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: options.skip,
        take: options.take,
        include: { actor: ACTOR_SELECT },
      }),
      prisma.auditLog.count({ where }),
    ]);
    return { logs, total };
  },
};
