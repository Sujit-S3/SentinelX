/**
 * Mirrors server/src/services/*.ts's actual DTO shapes and
 * server/src/openapi/registry.ts's schemas — the backend is the source of
 * truth (see docs/api.md). All timestamp fields are ISO 8601 strings, not
 * Date objects: this is what actually arrives over JSON: format at the
 * point of display, never assume a Date.
 */

export type Role = 'ADMIN' | 'ANALYST' | 'VIEWER';

export type AlertSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type AlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'FALSE_POSITIVE';

export type IncidentStatus = 'OPEN' | 'INVESTIGATING' | 'CONTAINED' | 'RESOLVED' | 'CLOSED';

export type EventType =
  | 'LOGIN_SUCCESS'
  | 'LOGIN_FAILURE'
  | 'MULTIPLE_FAILED_LOGINS'
  | 'SUSPICIOUS_IP'
  | 'SUSPICIOUS_DOMAIN'
  | 'PRIVILEGE_CHANGE'
  | 'UNUSUAL_ACCESS'
  | 'API_ABUSE'
  | 'RATE_LIMIT_TRIGGERED';

// ---------------------------------------------------------------------------
// Envelopes
// ---------------------------------------------------------------------------

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ApiSuccess<T> {
  success: true;
  data: T;
  pagination?: Pagination;
}

export interface ApiErrorBody {
  success: false;
  error: {
    code: string;
    message: string;
    requestId?: string;
  };
}

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

/** SafeUser — never includes passwordHash. */
export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  isActive: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

/** PersonSummary — the minimal shape used for Alert/Incident assignee/creator. */
export interface PersonSummary {
  id: string;
  name: string;
  email: string;
}

/** AuditActorSummary — includes role since /api/audit-logs is itself ADMIN-only. */
export interface AuditActorSummary {
  id: string;
  email: string;
  name: string;
  role: Role;
}

// ---------------------------------------------------------------------------
// Security events
// ---------------------------------------------------------------------------

export interface SecurityEvent {
  id: string;
  type: EventType;
  /** Authoritative — only ever set by trusted internal callers. */
  severity: AlertSeverity;
  /** Provisional/non-authoritative claim from a manual caller, if any. */
  sourceReportedSeverity: AlertSeverity | null;
  sourceIp: string;
  userId: string | null;
  metadata: Record<string, unknown>;
  userAgent: string | null;
  geoCountry: string | null;
  geoCity: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Alerts
// ---------------------------------------------------------------------------

export interface Alert {
  id: string;
  title: string;
  description: string;
  severity: AlertSeverity;
  status: AlertStatus;
  ruleId: string;
  sourceIp: string | null;
  assignedTo: PersonSummary | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

export interface AlertDetail extends Alert {
  metadata: Record<string, unknown>;
  events: SecurityEvent[];
  incident: { id: string; title: string; status: IncidentStatus } | null;
}

// ---------------------------------------------------------------------------
// Incidents
// ---------------------------------------------------------------------------

export interface Incident {
  id: string;
  title: string;
  description: string;
  severity: AlertSeverity;
  status: IncidentStatus;
  createdBy: PersonSummary;
  assignedTo: PersonSummary | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

export interface IncidentNote {
  id: string;
  incidentId: string;
  author: PersonSummary;
  content: string;
  createdAt: string;
}

export interface IncidentAlertSummary {
  id: string;
  title: string;
  severity: AlertSeverity;
  status: AlertStatus;
  ruleId: string;
  createdAt: string;
  events: SecurityEvent[];
}

export interface IncidentDetail extends Incident {
  alerts: IncidentAlertSummary[];
  notes: IncidentNote[];
}

// ---------------------------------------------------------------------------
// Audit logs
// ---------------------------------------------------------------------------

export interface AuditLog {
  id: string;
  actor: AuditActorSummary | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export interface DashboardRange {
  startDate: string;
  endDate: string;
}

export interface DashboardSummary {
  range: DashboardRange;
  totalEvents: number;
  criticalAlerts: number;
  activeIncidents: number;
  failedLogins: number;
  suspiciousIps: number;
  openAlerts: number;
  resolvedAlerts: number;
}

export type DashboardInterval = 'hour' | 'day';

export interface TrendPoint {
  bucket: string;
  eventCount: number;
  alertCount: number;
  incidentCount: number;
  failedLoginCount: number;
}

export interface DashboardTrends {
  range: DashboardRange;
  interval: DashboardInterval;
  points: TrendPoint[];
}

export interface SeverityCount {
  severity: AlertSeverity;
  count: number;
}

export interface DashboardSeverityDistribution {
  range: DashboardRange;
  distribution: SeverityCount[];
}

export type TimelineSource = 'SecurityEvent' | 'Alert' | 'Incident';

export interface TimelineEntry {
  timestamp: string;
  type: string;
  severity: AlertSeverity;
  source: TimelineSource;
  summary: string;
  referenceId: string;
}

export interface DashboardTimeline {
  range: DashboardRange;
  entries: TimelineEntry[];
}

export interface TopSourceEntry {
  sourceIp: string;
  eventCount: number;
  failedLoginCount: number;
  alertCount: number;
}

export interface DashboardTopSources {
  range: DashboardRange;
  sources: TopSourceEntry[];
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export interface LoginResponse {
  accessToken: string;
  user: User;
}

export interface RefreshResponse {
  accessToken: string;
}
