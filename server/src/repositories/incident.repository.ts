import type {
  AlertSeverity,
  Incident,
  IncidentAlert,
  IncidentStatus,
  Prisma,
} from '@prisma/client';
import { prisma } from './prismaClient';

const ASSIGNEE_SELECT = {
  select: { id: true, name: true, email: true },
} satisfies { select: Prisma.UserSelect };

export type PersonSummary = { id: string; name: string; email: string };

export interface CreateIncidentInput {
  title: string;
  description: string;
  severity: AlertSeverity;
  createdById: string;
}

export interface IncidentFilters {
  status?: IncidentStatus;
  assignedToId?: string;
  createdById?: string;
  startDate?: Date;
  endDate?: Date;
}

export interface ListIncidentsOptions {
  filters: IncidentFilters;
  skip: number;
  take: number;
}

export type IncidentWithPeople = Incident & {
  assignedTo: PersonSummary | null;
  createdBy: PersonSummary;
};

export type IncidentWithRelations = IncidentWithPeople & {
  alerts: {
    alert: Prisma.AlertGetPayload<{ include: { events: { include: { event: true } } } }>;
  }[];
  notes: (Prisma.IncidentNoteGetPayload<object> & { author: PersonSummary })[];
};

function buildIncidentWhere(filters: IncidentFilters): Prisma.IncidentWhereInput {
  const where: Prisma.IncidentWhereInput = {};
  if (filters.status) where.status = filters.status;
  if (filters.assignedToId) where.assignedToId = filters.assignedToId;
  if (filters.createdById) where.createdById = filters.createdById;
  if (filters.startDate || filters.endDate) {
    where.createdAt = {
      ...(filters.startDate ? { gte: filters.startDate } : {}),
      ...(filters.endDate ? { lte: filters.endDate } : {}),
    };
  }
  return where;
}

export const incidentRepository = {
  create(data: CreateIncidentInput): Promise<Incident> {
    return prisma.incident.create({ data });
  },

  /** Creates the Incident and its one IncidentAlert link atomically (a
   *  single nested write, same pattern as Alert+AlertEvent in
   *  alert.repository.ts). Callers must catch a P2002 on
   *  IncidentAlert.alertId (its primary key, as of Phase 6 — see the
   *  schema comment) as "this alert was already promoted, likely by a
   *  concurrent request" — see services/incident.service.ts. */
  createWithAlert(data: CreateIncidentInput, alertId: string): Promise<Incident> {
    return prisma.incident.create({
      data: { ...data, alerts: { create: [{ alertId }] } },
    });
  },

  findById(id: string): Promise<Incident | null> {
    return prisma.incident.findUnique({ where: { id } });
  },

  /** The at-most-one incident for a given alert, if it's been promoted —
   *  `alertId` is IncidentAlert's primary key as of Phase 6, so this is a
   *  single indexed unique lookup, not a scan. Used for promotion's
   *  idempotency check and its P2002-recovery path. */
  findByAlertId(alertId: string): Promise<(IncidentAlert & { incident: Incident }) | null> {
    return prisma.incidentAlert.findUnique({ where: { alertId }, include: { incident: true } });
  },

  async list(
    options: ListIncidentsOptions,
  ): Promise<{ incidents: IncidentWithPeople[]; total: number }> {
    const where = buildIncidentWhere(options.filters);
    const [incidents, total] = await Promise.all([
      prisma.incident.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: options.skip,
        take: options.take,
        include: { assignedTo: ASSIGNEE_SELECT, createdBy: ASSIGNEE_SELECT },
      }),
      prisma.incident.count({ where }),
    ]);
    return { incidents, total };
  },

  /** The incident detail view: creator/assignee summaries, every
   *  associated alert with *its* triggering SecurityEvents, and every
   *  investigation note with its author — one query, nested includes
   *  (Prisma batches these; not N+1). Notes are returned oldest-first
   *  (a timeline reads naturally top-to-bottom), unlike every list
   *  endpoint in this system, which is newest-first by convention. */
  findByIdWithRelations(id: string): Promise<IncidentWithRelations | null> {
    return prisma.incident.findUnique({
      where: { id },
      include: {
        assignedTo: ASSIGNEE_SELECT,
        createdBy: ASSIGNEE_SELECT,
        alerts: { include: { alert: { include: { events: { include: { event: true } } } } } },
        notes: { include: { author: ASSIGNEE_SELECT }, orderBy: { createdAt: 'asc' } },
      },
    }) as Promise<IncidentWithRelations | null>;
  },

  /** Same conditional-UPDATE concurrency-safety pattern as
   *  Alert.updateStatusConditional — see that method's doc comment. */
  async updateStatusConditional(
    id: string,
    expectedStatus: IncidentStatus,
    newStatus: IncidentStatus,
    resolvedAt?: Date | null,
  ): Promise<number> {
    const result = await prisma.incident.updateMany({
      where: { id, status: expectedStatus },
      data: { status: newStatus, resolvedAt },
    });
    return result.count;
  },

  updateAssignee(id: string, assignedToId: string | null): Promise<Incident> {
    return prisma.incident.update({ where: { id }, data: { assignedToId } });
  },
};
