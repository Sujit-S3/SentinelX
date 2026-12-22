import type { AlertSeverity, IncidentStatus } from '@prisma/client';
import {
  incidentRepository,
  type IncidentFilters,
  type IncidentWithPeople,
  type IncidentWithRelations,
  type PersonSummary,
} from '../repositories/incident.repository';
import { incidentNoteRepository } from '../repositories/incidentNote.repository';
import { userRepository } from '../repositories/user.repository';
import { toSafeSecurityEvent, type SafeSecurityEvent } from './securityEvent.service';
import { AuditAction, recordAuditLog } from './audit.service';
import type { AuthenticatedUser, RequestContext } from '../types/auth';
import {
  AuthorizationError,
  ConflictError,
  InvalidStateTransitionError,
  NotFoundError,
  ValidationError,
} from '../utils/errors';

// ---------------------------------------------------------------------------
// Incident state machine
// ---------------------------------------------------------------------------

/**
 * Legal IncidentStatus transitions — deliberately not a straight line
 * (OPEN -> INVESTIGATING -> CONTAINED -> RESOLVED -> CLOSED), per real
 * analyst workflows: work moves back to INVESTIGATING from CONTAINED or
 * RESOLVED when more is needed, and every non-closed state can close
 * directly (a mistakenly-opened incident shouldn't require a full
 * lifecycle just to close). OPEN cannot jump straight to CONTAINED —
 * claiming something is "contained" implies at least some investigation
 * happened first. See docs/architecture.md's "Alert Management & Incident
 * Response" for the full rationale table.
 */
const INCIDENT_TRANSITIONS: Record<IncidentStatus, readonly IncidentStatus[]> = {
  OPEN: ['INVESTIGATING', 'RESOLVED', 'CLOSED'],
  INVESTIGATING: ['OPEN', 'CONTAINED', 'RESOLVED', 'CLOSED'],
  CONTAINED: ['INVESTIGATING', 'RESOLVED', 'CLOSED'],
  RESOLVED: ['INVESTIGATING', 'CLOSED'],
  CLOSED: ['INVESTIGATING'],
};

/** The one transition restricted beyond the base ADMIN+ANALYST baseline:
 *  reopening a CLOSED incident is a deliberate, elevated action (routine
 *  analysts shouldn't casually reopen closed investigation history), not
 *  a routine workflow step — ADMIN only. Every other legal transition is
 *  available to both roles; VIEWER can perform none (enforced at the
 *  route layer via requireRole, same baseline as alerts). */
const ADMIN_ONLY_TRANSITIONS: ReadonlySet<string> = new Set(['CLOSED->INVESTIGATING']);

export function isLegalIncidentTransition(from: IncidentStatus, to: IncidentStatus): boolean {
  return INCIDENT_TRANSITIONS[from].includes(to);
}

function requiresAdmin(from: IncidentStatus, to: IncidentStatus): boolean {
  return ADMIN_ONLY_TRANSITIONS.has(`${from}->${to}`);
}

/** Set on entering RESOLVED; cleared on leaving it (unlike Alert, an
 *  Incident *can* leave RESOLVED — RESOLVED -> INVESTIGATING or -> CLOSED
 *  are both legal); left untouched (Prisma `undefined`) for every other
 *  transition. */
function computeIncidentResolvedAt(
  previousStatus: IncidentStatus,
  newStatus: IncidentStatus,
): Date | null | undefined {
  if (newStatus === 'RESOLVED') return new Date();
  if (previousStatus === 'RESOLVED') return null;
  return undefined;
}

// ---------------------------------------------------------------------------
// DTOs — the only shapes an Incident/IncidentNote are ever returned in.
// ---------------------------------------------------------------------------

export interface SafeIncident {
  id: string;
  title: string;
  description: string;
  severity: AlertSeverity;
  status: IncidentStatus;
  createdBy: PersonSummary;
  assignedTo: PersonSummary | null;
  createdAt: Date;
  updatedAt: Date;
  resolvedAt: Date | null;
}

export interface SafeIncidentNote {
  id: string;
  incidentId: string;
  author: PersonSummary;
  content: string;
  createdAt: Date;
}

export interface IncidentAlertSummary {
  id: string;
  title: string;
  severity: AlertSeverity;
  status: string;
  ruleId: string;
  createdAt: Date;
  events: SafeSecurityEvent[];
}

export interface IncidentDetail extends SafeIncident {
  alerts: IncidentAlertSummary[];
  notes: SafeIncidentNote[];
}

function toSafeIncident(incident: IncidentWithPeople): SafeIncident {
  return {
    id: incident.id,
    title: incident.title,
    description: incident.description,
    severity: incident.severity,
    status: incident.status,
    createdBy: incident.createdBy,
    assignedTo: incident.assignedTo,
    createdAt: incident.createdAt,
    updatedAt: incident.updatedAt,
    resolvedAt: incident.resolvedAt,
  };
}

function toIncidentDetail(incident: IncidentWithRelations): IncidentDetail {
  return {
    ...toSafeIncident(incident),
    alerts: incident.alerts.map((link) => ({
      id: link.alert.id,
      title: link.alert.title,
      severity: link.alert.severity,
      status: link.alert.status,
      ruleId: link.alert.ruleId,
      createdAt: link.alert.createdAt,
      events: link.alert.events.map((e) => toSafeSecurityEvent(e.event)),
    })),
    notes: incident.notes.map((note) => ({
      id: note.id,
      incidentId: note.incidentId,
      author: note.author,
      content: note.note,
      createdAt: note.createdAt,
    })),
  };
}

async function refetchSafeIncident(id: string): Promise<SafeIncident> {
  const incident = await incidentRepository.findByIdWithRelations(id);
  // Guaranteed non-null: called immediately after a successful write to
  // this same row, and nothing in this codebase deletes Incidents.
  return toSafeIncident(incident as IncidentWithPeople);
}

// ---------------------------------------------------------------------------
// Service functions
// ---------------------------------------------------------------------------

export interface CreateIncidentInput {
  title: string;
  description: string;
  severity: AlertSeverity;
}

/** Direct (non-promotion) creation — see validators/incident.validators.ts
 *  for why assignment isn't accepted here. ADMIN and ANALYST may both
 *  create incidents, matching ANALYST's broader "investigation/triage"
 *  baseline (docs/architecture.md) — consistent with ANALYST already being
 *  able to create one indirectly via alert promotion. */
export async function createIncident(
  input: CreateIncidentInput,
  actor: AuthenticatedUser,
  context: RequestContext,
): Promise<SafeIncident> {
  const incident = await incidentRepository.create({
    title: input.title,
    description: input.description,
    severity: input.severity,
    createdById: actor.id,
  });

  await recordAuditLog({
    actorId: actor.id,
    action: AuditAction.INCIDENT_CREATED,
    resourceType: 'Incident',
    resourceId: incident.id,
    ipAddress: context.ipAddress,
    userAgent: context.userAgent,
  });

  return refetchSafeIncident(incident.id);
}

export interface ListIncidentsResult {
  incidents: SafeIncident[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export async function listIncidents(
  filters: IncidentFilters,
  page: number,
  limit: number,
): Promise<ListIncidentsResult> {
  const { incidents, total } = await incidentRepository.list({
    filters,
    skip: (page - 1) * limit,
    take: limit,
  });
  return {
    incidents: incidents.map(toSafeIncident),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}

export async function getIncidentById(id: string): Promise<IncidentDetail> {
  const incident = await incidentRepository.findByIdWithRelations(id);
  if (!incident) throw new NotFoundError('Incident not found');
  return toIncidentDetail(incident);
}

/**
 * Same conditional-UPDATE concurrency pattern as Alert (see
 * alert.service.ts's changeAlertStatus) — validated against
 * INCIDENT_TRANSITIONS, then `WHERE id AND status = <status just read>`;
 * zero rows matched means another request changed it first, surfaced as a
 * ConflictError rather than silently overwritten. CLOSED -> INVESTIGATING
 * additionally requires the actor to be ADMIN.
 */
export async function changeIncidentStatus(
  incidentId: string,
  requestedStatus: IncidentStatus,
  actor: AuthenticatedUser,
  context: RequestContext,
): Promise<SafeIncident> {
  const incident = await incidentRepository.findById(incidentId);
  if (!incident) throw new NotFoundError('Incident not found');

  if (!isLegalIncidentTransition(incident.status, requestedStatus)) {
    throw new InvalidStateTransitionError(
      `Cannot transition incident from ${incident.status} to ${requestedStatus}`,
    );
  }
  if (requiresAdmin(incident.status, requestedStatus) && actor.role !== 'ADMIN') {
    throw new AuthorizationError('Only ADMIN may reopen a closed incident');
  }

  const updatedCount = await incidentRepository.updateStatusConditional(
    incidentId,
    incident.status,
    requestedStatus,
    computeIncidentResolvedAt(incident.status, requestedStatus),
  );
  if (updatedCount === 0) {
    throw new ConflictError('Incident status was changed by another action — refresh and retry');
  }

  await recordAuditLog({
    actorId: actor.id,
    action: AuditAction.INCIDENT_STATUS_CHANGED,
    resourceType: 'Incident',
    resourceId: incidentId,
    ipAddress: context.ipAddress,
    userAgent: context.userAgent,
    metadata: { previousStatus: incident.status, newStatus: requestedStatus },
  });

  return refetchSafeIncident(incidentId);
}

/** Same principle as Alert assignment: `userId: null` unassigns; a
 *  non-null target must exist, be active, and be ADMIN/ANALYST — read
 *  fresh from the database, never trusted from the client. */
export async function assignIncident(
  incidentId: string,
  userId: string | null,
  actor: AuthenticatedUser,
  context: RequestContext,
): Promise<SafeIncident> {
  const incident = await incidentRepository.findById(incidentId);
  if (!incident) throw new NotFoundError('Incident not found');

  if (userId !== null) {
    const target = await userRepository.findById(userId);
    if (!target) throw new ValidationError('Assignee does not reference an existing user');
    if (!target.isActive)
      throw new ValidationError('Cannot assign an incident to an inactive user');
    if (target.role === 'VIEWER')
      throw new ValidationError('Cannot assign an incident to a VIEWER');
  }

  await incidentRepository.updateAssignee(incidentId, userId);

  await recordAuditLog({
    actorId: actor.id,
    action: userId ? AuditAction.INCIDENT_ASSIGNED : AuditAction.INCIDENT_UNASSIGNED,
    resourceType: 'Incident',
    resourceId: incidentId,
    ipAddress: context.ipAddress,
    userAgent: context.userAgent,
    metadata: { previousAssigneeId: incident.assignedToId, newAssigneeId: userId },
  });

  return refetchSafeIncident(incidentId);
}

/**
 * Append-only: no edit/delete path exists anywhere in this codebase for a
 * note (see incidentNote.repository.ts). The authenticated actor is
 * always the author — content is the only client-controlled field
 * (validators/incident.validators.ts rejects authorId/createdAt/id
 * outright via .strict()).
 */
export async function addIncidentNote(
  incidentId: string,
  content: string,
  actor: AuthenticatedUser,
  context: RequestContext,
): Promise<SafeIncidentNote> {
  const incident = await incidentRepository.findById(incidentId);
  if (!incident) throw new NotFoundError('Incident not found');

  const author = await userRepository.findById(actor.id);
  if (!author) throw new NotFoundError('Authenticated user no longer exists');

  const note = await incidentNoteRepository.create({
    incidentId,
    authorId: actor.id,
    note: content,
  });

  await recordAuditLog({
    actorId: actor.id,
    action: AuditAction.INCIDENT_NOTE_ADDED,
    resourceType: 'IncidentNote',
    resourceId: note.id,
    ipAddress: context.ipAddress,
    userAgent: context.userAgent,
    metadata: { incidentId },
  });

  return {
    id: note.id,
    incidentId: note.incidentId,
    author: { id: author.id, name: author.name, email: author.email },
    content: note.note,
    createdAt: note.createdAt,
  };
}
