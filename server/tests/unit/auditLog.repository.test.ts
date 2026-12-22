import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/prismaClient', () => ({
  prisma: {
    auditLog: { findMany: vi.fn(), count: vi.fn(), create: vi.fn() },
  },
}));

import { auditLogRepository } from '../../src/repositories/auditLog.repository';
import { prisma } from '../../src/repositories/prismaClient';
import { AuditAction, recordAuditLog } from '../../src/services/audit.service';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('auditLogRepository.list', () => {
  beforeEach(() => {
    vi.mocked(prisma.auditLog.findMany).mockResolvedValue([]);
    vi.mocked(prisma.auditLog.count).mockResolvedValue(0);
  });

  it('queries with an empty where clause when no filters are given', async () => {
    await auditLogRepository.list({ filters: {}, skip: 0, take: 50 });
    const call = vi.mocked(prisma.auditLog.findMany).mock.calls[0]?.[0];
    expect(call?.where).toEqual({});
  });

  it('filters by action alone', async () => {
    await auditLogRepository.list({
      filters: { action: AuditAction.LOGIN_SUCCESS },
      skip: 0,
      take: 50,
    });
    const call = vi.mocked(prisma.auditLog.findMany).mock.calls[0]?.[0];
    expect(call?.where).toEqual({ action: AuditAction.LOGIN_SUCCESS });
  });

  it('filters by resourceType alone', async () => {
    await auditLogRepository.list({ filters: { resourceType: 'Alert' }, skip: 0, take: 50 });
    const call = vi.mocked(prisma.auditLog.findMany).mock.calls[0]?.[0];
    expect(call?.where).toEqual({ resourceType: 'Alert' });
  });

  it('filters by resourceId alone', async () => {
    await auditLogRepository.list({ filters: { resourceId: 'alert-1' }, skip: 0, take: 50 });
    const call = vi.mocked(prisma.auditLog.findMany).mock.calls[0]?.[0];
    expect(call?.where).toEqual({ resourceId: 'alert-1' });
  });

  it('filters by actorId alone', async () => {
    await auditLogRepository.list({ filters: { actorId: 'user-1' }, skip: 0, take: 50 });
    const call = vi.mocked(prisma.auditLog.findMany).mock.calls[0]?.[0];
    expect(call?.where).toEqual({ actorId: 'user-1' });
  });

  it('filters by startDate alone (gte)', async () => {
    const start = new Date('2026-01-01T00:00:00Z');
    await auditLogRepository.list({ filters: { startDate: start }, skip: 0, take: 50 });
    const call = vi.mocked(prisma.auditLog.findMany).mock.calls[0]?.[0];
    expect(call?.where).toEqual({ createdAt: { gte: start } });
  });

  it('filters by endDate alone (lte)', async () => {
    const end = new Date('2026-01-31T23:59:59Z');
    await auditLogRepository.list({ filters: { endDate: end }, skip: 0, take: 50 });
    const call = vi.mocked(prisma.auditLog.findMany).mock.calls[0]?.[0];
    expect(call?.where).toEqual({ createdAt: { lte: end } });
  });

  it('combines startDate and endDate into a single range condition', async () => {
    const start = new Date('2026-01-01T00:00:00Z');
    const end = new Date('2026-01-31T23:59:59Z');
    await auditLogRepository.list({
      filters: { startDate: start, endDate: end },
      skip: 0,
      take: 50,
    });
    const call = vi.mocked(prisma.auditLog.findMany).mock.calls[0]?.[0];
    expect(call?.where).toEqual({ createdAt: { gte: start, lte: end } });
  });

  it('combines multiple distinct filters (action + resourceType + actorId) in one query', async () => {
    await auditLogRepository.list({
      filters: {
        action: AuditAction.ALERT_STATUS_CHANGED,
        resourceType: 'Alert',
        actorId: 'user-1',
      },
      skip: 0,
      take: 50,
    });
    const call = vi.mocked(prisma.auditLog.findMany).mock.calls[0]?.[0];
    expect(call?.where).toEqual({
      action: AuditAction.ALERT_STATUS_CHANGED,
      resourceType: 'Alert',
      actorId: 'user-1',
    });
  });

  it('always orders by createdAt descending — there is no client-controlled sort field anywhere above this layer', async () => {
    await auditLogRepository.list({ filters: {}, skip: 0, take: 50 });
    const call = vi.mocked(prisma.auditLog.findMany).mock.calls[0]?.[0];
    expect(call?.orderBy).toEqual({ createdAt: 'desc' });
  });

  it('passes skip/take through verbatim (mandatory: repository query uses bounded pagination — bounds are enforced by the validator upstream, not re-derived here)', async () => {
    await auditLogRepository.list({ filters: {}, skip: 100, take: 25 });
    const call = vi.mocked(prisma.auditLog.findMany).mock.calls[0]?.[0];
    expect(call?.skip).toBe(100);
    expect(call?.take).toBe(25);
  });

  it('includes a minimal actor summary (id, email, name, role only)', async () => {
    await auditLogRepository.list({ filters: {}, skip: 0, take: 50 });
    const call = vi.mocked(prisma.auditLog.findMany).mock.calls[0]?.[0];
    expect(call?.include).toEqual({
      actor: { select: { id: true, email: true, name: true, role: true } },
    });
  });

  it('runs the count query against the same where clause used for the page query', async () => {
    await auditLogRepository.list({ filters: { resourceType: 'Incident' }, skip: 0, take: 50 });
    const countCall = vi.mocked(prisma.auditLog.count).mock.calls[0]?.[0];
    expect(countCall?.where).toEqual({ resourceType: 'Incident' });
  });

  it('returns both the page of logs and the total count', async () => {
    const row = { id: 'log-1' };
    vi.mocked(prisma.auditLog.findMany).mockResolvedValue([row] as never);
    vi.mocked(prisma.auditLog.count).mockResolvedValue(1);
    const result = await auditLogRepository.list({ filters: {}, skip: 0, take: 50 });
    expect(result).toEqual({ logs: [row], total: 1 });
  });
});

describe('recordAuditLog (regression — this remediation is read-only and must not alter the existing write path)', () => {
  it('still writes through prisma.auditLog.create with the exact shape every Phase 3-6 call site relies on', async () => {
    vi.mocked(prisma.auditLog.create).mockResolvedValue({} as never);
    await recordAuditLog({
      actorId: 'user-1',
      action: AuditAction.LOGIN_SUCCESS,
      resourceType: 'User',
      resourceId: 'user-1',
      ipAddress: '203.0.113.7',
      userAgent: 'test-agent',
      metadata: { foo: 'bar' },
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: {
        actorId: 'user-1',
        action: AuditAction.LOGIN_SUCCESS,
        resourceType: 'User',
        resourceId: 'user-1',
        ipAddress: '203.0.113.7',
        userAgent: 'test-agent',
        metadata: { foo: 'bar' },
      },
    });
  });

  it('remains best-effort: a write failure is swallowed, never thrown, so it cannot break the alert/incident/auth action it is recording', async () => {
    vi.mocked(prisma.auditLog.create).mockRejectedValue(new Error('db down'));
    await expect(
      recordAuditLog({ actorId: null, action: AuditAction.LOGIN_FAILURE, resourceType: 'User' }),
    ).resolves.toBeUndefined();
  });
});
