import type { AlertStatus, IncidentStatus } from '../../types/api';

/**
 * These tables exist for exactly one reason: deciding which status-change
 * buttons to *show*. They are a courtesy to the user, not an
 * authorization boundary — the backend (server/src/services/alert.service.ts's
 * ALERT_TRANSITIONS) re-validates every transition unconditionally and
 * returns 409 INVALID_STATE_TRANSITION for anything illegal regardless of
 * what this file says. If these two ever drift apart, the backend wins;
 * the only symptom is a button that shouldn't have been offered.
 */
export const ALERT_TRANSITIONS: Record<AlertStatus, readonly AlertStatus[]> = {
  OPEN: ['ACKNOWLEDGED', 'RESOLVED', 'FALSE_POSITIVE'],
  ACKNOWLEDGED: ['OPEN', 'RESOLVED', 'FALSE_POSITIVE'],
  RESOLVED: [],
  FALSE_POSITIVE: [],
};

export function legalAlertTransitions(from: AlertStatus): readonly AlertStatus[] {
  return ALERT_TRANSITIONS[from];
}

/** Mirrors incident.service.ts's INCIDENT_TRANSITIONS — same caveat as above. */
export const INCIDENT_TRANSITIONS: Record<IncidentStatus, readonly IncidentStatus[]> = {
  OPEN: ['INVESTIGATING', 'RESOLVED', 'CLOSED'],
  INVESTIGATING: ['OPEN', 'CONTAINED', 'RESOLVED', 'CLOSED'],
  CONTAINED: ['INVESTIGATING', 'RESOLVED', 'CLOSED'],
  RESOLVED: ['INVESTIGATING', 'CLOSED'],
  CLOSED: ['INVESTIGATING'],
};

export function legalIncidentTransitions(from: IncidentStatus): readonly IncidentStatus[] {
  return INCIDENT_TRANSITIONS[from];
}

/** Mirrors incident.service.ts's ADMIN_ONLY_TRANSITIONS — the one
 *  transition ANALYST can't perform even though it's otherwise "legal". */
const ADMIN_ONLY_INCIDENT_TRANSITIONS = new Set(['CLOSED->INVESTIGATING']);

export function incidentTransitionRequiresAdmin(from: IncidentStatus, to: IncidentStatus): boolean {
  return ADMIN_ONLY_INCIDENT_TRANSITIONS.has(`${from}->${to}`);
}
