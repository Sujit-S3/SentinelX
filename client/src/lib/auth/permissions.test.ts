import { describe, expect, it } from 'vitest';
import {
  canIngestEvents,
  canManageAlerts,
  canManageIncidents,
  canPerformIncidentTransition,
  canViewAuditLogs,
  canViewUsers,
  isAdmin,
} from './permissions';

describe('role-based permission checks (UX only — mirrors the backend RBAC matrix)', () => {
  it('ADMIN passes every check', () => {
    expect(isAdmin('ADMIN')).toBe(true);
    expect(canViewUsers('ADMIN')).toBe(true);
    expect(canViewAuditLogs('ADMIN')).toBe(true);
    expect(canIngestEvents('ADMIN')).toBe(true);
    expect(canManageAlerts('ADMIN')).toBe(true);
    expect(canManageIncidents('ADMIN')).toBe(true);
  });

  it('ANALYST can manage but not view ADMIN-only surfaces', () => {
    expect(isAdmin('ANALYST')).toBe(false);
    expect(canViewUsers('ANALYST')).toBe(false);
    expect(canViewAuditLogs('ANALYST')).toBe(false);
    expect(canIngestEvents('ANALYST')).toBe(true);
    expect(canManageAlerts('ANALYST')).toBe(true);
    expect(canManageIncidents('ANALYST')).toBe(true);
  });

  it('VIEWER fails every management/admin check — strictly read-only', () => {
    expect(isAdmin('VIEWER')).toBe(false);
    expect(canViewUsers('VIEWER')).toBe(false);
    expect(canViewAuditLogs('VIEWER')).toBe(false);
    expect(canIngestEvents('VIEWER')).toBe(false);
    expect(canManageAlerts('VIEWER')).toBe(false);
    expect(canManageIncidents('VIEWER')).toBe(false);
  });

  it('an undefined role (not yet loaded) fails every check rather than defaulting to allow', () => {
    expect(canViewUsers(undefined)).toBe(false);
    expect(canManageAlerts(undefined)).toBe(false);
    expect(canManageIncidents(undefined)).toBe(false);
  });
});

describe('canPerformIncidentTransition — the one non-blanket RBAC rule', () => {
  it('ADMIN can reopen a CLOSED incident', () => {
    expect(canPerformIncidentTransition('ADMIN', 'CLOSED', 'INVESTIGATING')).toBe(true);
  });

  it('ANALYST cannot reopen a CLOSED incident, even though ANALYST can manage incidents generally', () => {
    expect(canManageIncidents('ANALYST')).toBe(true);
    expect(canPerformIncidentTransition('ANALYST', 'CLOSED', 'INVESTIGATING')).toBe(false);
  });

  it('ANALYST can perform every other incident transition normally', () => {
    expect(canPerformIncidentTransition('ANALYST', 'OPEN', 'INVESTIGATING')).toBe(true);
    expect(canPerformIncidentTransition('ANALYST', 'INVESTIGATING', 'CONTAINED')).toBe(true);
  });

  it('VIEWER cannot perform any incident transition', () => {
    expect(canPerformIncidentTransition('VIEWER', 'OPEN', 'INVESTIGATING')).toBe(false);
  });
});
