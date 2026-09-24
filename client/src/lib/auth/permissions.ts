import { incidentTransitionRequiresAdmin } from '../domain/stateMachines';
import type { IncidentStatus, Role } from '../../types/api';

/**
 * Mirrors the RBAC matrix documented in docs/architecture.md's "Phase 8 —
 * API Contract Hardening" exactly, one function per route-level
 * `requireRole` check. This is a UX convenience — deciding what to show —
 * never the actual authorization boundary; every one of these actions is
 * re-checked server-side regardless of what the frontend renders. See
 * lib/domain/stateMachines.ts for the one further wrinkle (incident
 * reopening) that isn't a blanket role check.
 */

const MANAGE_ROLES: readonly Role[] = ['ADMIN', 'ANALYST'];

export function isAdmin(role: Role | undefined): boolean {
  return role === 'ADMIN';
}

export function canViewUsers(role: Role | undefined): boolean {
  return isAdmin(role);
}

export function canViewAuditLogs(role: Role | undefined): boolean {
  return isAdmin(role);
}

export function canIngestEvents(role: Role | undefined): boolean {
  return !!role && MANAGE_ROLES.includes(role);
}

export function canManageAlerts(role: Role | undefined): boolean {
  return !!role && MANAGE_ROLES.includes(role);
}

export function canManageIncidents(role: Role | undefined): boolean {
  return !!role && MANAGE_ROLES.includes(role);
}

export function canPerformIncidentTransition(
  role: Role | undefined,
  from: IncidentStatus,
  to: IncidentStatus,
): boolean {
  if (!canManageIncidents(role)) return false;
  if (incidentTransitionRequiresAdmin(from, to)) return isAdmin(role);
  return true;
}
