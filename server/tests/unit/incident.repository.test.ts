import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/prismaClient', () => ({
  prisma: {
    incident: { create: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
    incidentAlert: { findUnique: vi.fn() },
  },
}));

import { incidentRepository } from '../../src/repositories/incident.repository';
import { prisma } from '../../src/repositories/prismaClient';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('incidentRepository.createWithAlert', () => {
  it('creates the Incident and its one IncidentAlert link in a single nested write', async () => {
    vi.mocked(prisma.incident.create).mockResolvedValue({ id: 'incident-1' } as never);

    await incidentRepository.createWithAlert(
      { title: 'T', description: 'D', severity: 'HIGH', createdById: 'user-1' },
      'alert-1',
    );

    expect(prisma.incident.create).toHaveBeenCalledTimes(1);
    const call = vi.mocked(prisma.incident.create).mock.calls[0]?.[0];
    expect(call?.data).toMatchObject({
      title: 'T',
      description: 'D',
      severity: 'HIGH',
      createdById: 'user-1',
      alerts: { create: [{ alertId: 'alert-1' }] },
    });
  });
});

describe('incidentRepository.findByAlertId', () => {
  it('looks up by the alertId unique constraint (IncidentAlert primary key as of Phase 6), including the incident', async () => {
    vi.mocked(prisma.incidentAlert.findUnique).mockResolvedValue(null);
    await incidentRepository.findByAlertId('alert-1');
    expect(prisma.incidentAlert.findUnique).toHaveBeenCalledWith({
      where: { alertId: 'alert-1' },
      include: { incident: true },
    });
  });
});

describe('incidentRepository.updateStatusConditional', () => {
  it('conditions the UPDATE on id AND the expected (just-read) status', async () => {
    vi.mocked(prisma.incident.updateMany).mockResolvedValue({ count: 1 });

    const count = await incidentRepository.updateStatusConditional(
      'incident-1',
      'OPEN',
      'INVESTIGATING',
    );

    expect(count).toBe(1);
    expect(prisma.incident.updateMany).toHaveBeenCalledWith({
      where: { id: 'incident-1', status: 'OPEN' },
      data: { status: 'INVESTIGATING', resolvedAt: undefined },
    });
  });

  it('returns 0 when the row no longer matches the expected status', async () => {
    vi.mocked(prisma.incident.updateMany).mockResolvedValue({ count: 0 });
    const count = await incidentRepository.updateStatusConditional(
      'incident-1',
      'OPEN',
      'INVESTIGATING',
    );
    expect(count).toBe(0);
  });

  it('can explicitly clear resolvedAt (null) when leaving RESOLVED', async () => {
    vi.mocked(prisma.incident.updateMany).mockResolvedValue({ count: 1 });
    await incidentRepository.updateStatusConditional(
      'incident-1',
      'RESOLVED',
      'INVESTIGATING',
      null,
    );
    const call = vi.mocked(prisma.incident.updateMany).mock.calls[0]?.[0];
    expect(call?.data).toEqual({ status: 'INVESTIGATING', resolvedAt: null });
  });
});
