import type { Alert, AlertSeverity, AlertStatus, Prisma } from '@prisma/client';
import { prisma } from './prismaClient';

export interface CreateAlertInput {
  title: string;
  description: string;
  severity: AlertSeverity;
  ruleId: string;
  dedupeKey: string;
  sourceIp?: string | null;
  metadata: Prisma.InputJsonObject;
}

/** A minimal, safe assignee summary — never a full User row (no email
 *  exposure concerns here since email is not sensitive in this system,
 *  but never role/isActive/failedLoginCount/etc — see docs/architecture.md
 *  "Alert Management & Incident Response"). */
const ASSIGNEE_SELECT = {
  select: { id: true, name: true, email: true },
} satisfies { select: Prisma.UserSelect };

export type AssigneeSummary = { id: string; name: string; email: string };

export interface AlertFilters {
  status?: AlertStatus;
  severity?: AlertSeverity;
  ruleId?: string;
  sourceIp?: string;
  assignedToId?: string;
  startDate?: Date;
  endDate?: Date;
}

export interface ListAlertsOptions {
  filters: AlertFilters;
  skip: number;
  take: number;
}

export type AlertWithAssignee = Alert & { assignedTo: AssigneeSummary | null };

export type AlertWithRelations = Alert & {
  assignedTo: AssigneeSummary | null;
  events: { event: Prisma.SecurityEventGetPayload<object> }[];
  incidents: { incidentId: string; incident: { id: string; title: string; status: string } }[];
};

function buildAlertWhere(filters: AlertFilters): Prisma.AlertWhereInput {
  const where: Prisma.AlertWhereInput = {};
  if (filters.status) where.status = filters.status;
  if (filters.severity) where.severity = filters.severity;
  if (filters.ruleId) where.ruleId = filters.ruleId;
  if (filters.sourceIp) where.sourceIp = filters.sourceIp;
  if (filters.assignedToId) where.assignedToId = filters.assignedToId;
  if (filters.startDate || filters.endDate) {
    where.createdAt = {
      ...(filters.startDate ? { gte: filters.startDate } : {}),
      ...(filters.endDate ? { lte: filters.endDate } : {}),
    };
  }
  return where;
}

export const alertRepository = {
  /** Creates the Alert and its AlertEvent evidence links in one atomic
   *  nested write. Callers are expected to catch a P2002 on the unique
   *  `dedupeKey` constraint as "already alerted" — see
   *  services/alert.service.ts. */
  createWithEvents(data: CreateAlertInput, eventIds: string[]): Promise<Alert> {
    return prisma.alert.create({
      data: {
        title: data.title,
        description: data.description,
        severity: data.severity,
        ruleId: data.ruleId,
        dedupeKey: data.dedupeKey,
        sourceIp: data.sourceIp ?? null,
        metadata: data.metadata,
        events: { create: eventIds.map((eventId) => ({ eventId })) },
      },
    });
  },

  findById(id: string): Promise<Alert | null> {
    return prisma.alert.findUnique({ where: { id } });
  },

  findByDedupeKey(dedupeKey: string): Promise<Alert | null> {
    return prisma.alert.findUnique({ where: { dedupeKey } });
  },

  /** Bounded, filtered search — always sorted createdAt DESC (see
   *  buildAlertWhere; no client-controlled sort field exists at any layer
   *  above this). Includes a minimal assignee summary so the list view
   *  never needs a second per-row lookup. */
  async list(
    options: ListAlertsOptions,
  ): Promise<{ alerts: AlertWithAssignee[]; total: number }> {
    const where = buildAlertWhere(options.filters);
    const [alerts, total] = await Promise.all([
      prisma.alert.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: options.skip,
        take: options.take,
        include: { assignedTo: ASSIGNEE_SELECT },
      }),
      prisma.alert.count({ where }),
    ]);
    return { alerts, total };
  },

  /** The alert detail view: assignee summary, the SecurityEvents that
   *  triggered it, and its incident (at most one — see IncidentAlert's
   *  schema comment) if promoted. One query with nested includes — Prisma
   *  batches these efficiently, not N+1. */
  findByIdWithRelations(id: string): Promise<AlertWithRelations | null> {
    return prisma.alert.findUnique({
      where: { id },
      include: {
        assignedTo: ASSIGNEE_SELECT,
        events: { include: { event: true } },
        incidents: { include: { incident: { select: { id: true, title: true, status: true } } } },
      },
    }) as Promise<AlertWithRelations | null>;
  },

  /** Conditional UPDATE (`WHERE id = ? AND status = ?`), not a blind write
   *  after a separate read — this is the concurrency-safety mechanism
   *  itself. Returns the number of rows matched: 0 means the alert's
   *  status no longer matches what the caller validated the transition
   *  against (another request changed it first), which the service layer
   *  treats as a conflict rather than silently overwriting. `resolvedAt`
   *  is left untouched (Prisma `undefined`) when omitted, so a transition
   *  that doesn't care about it doesn't have to pass anything. */
  async updateStatusConditional(
    id: string,
    expectedStatus: AlertStatus,
    newStatus: AlertStatus,
    resolvedAt?: Date | null,
  ): Promise<number> {
    const result = await prisma.alert.updateMany({
      where: { id, status: expectedStatus },
      data: { status: newStatus, resolvedAt },
    });
    return result.count;
  },

  updateAssignee(id: string, assignedToId: string | null): Promise<Alert> {
    return prisma.alert.update({ where: { id }, data: { assignedToId } });
  },

  /** Associates additional triggering events with an already-existing
   *  Alert (the dedupe-hit path — see services/alert.service.ts).
   *  `skipDuplicates` makes this naturally idempotent: AlertEvent's
   *  composite primary key (`@@id([alertId, eventId])`) already prevents a
   *  duplicate association from being written twice, and `skipDuplicates`
   *  is what turns that constraint into "ignore it" instead of a P2002 this
   *  caller would otherwise have to catch itself. Safe to call with an
   *  event that's already associated (a no-op for that one) alongside new
   *  ones in the same call. */
  attachEvents(alertId: string, eventIds: string[]): Promise<Prisma.BatchPayload> {
    return prisma.alertEvent.createMany({
      data: eventIds.map((eventId) => ({ alertId, eventId })),
      skipDuplicates: true,
    });
  },
};
