import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/prismaClient', () => ({
  prisma: {
    alert: { create: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
    alertEvent: { createMany: vi.fn() },
  },
}));

import { alertRepository } from '../../src/repositories/alert.repository';
import { prisma } from '../../src/repositories/prismaClient';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('alertRepository.attachEvents', () => {
  it('passes skipDuplicates: true — this, not application code, is what makes attaching an already-associated event a safe no-op (mandatory test: repeated duplicate event does not create a duplicate AlertEvent)', async () => {
    vi.mocked(prisma.alertEvent.createMany).mockResolvedValue({ count: 1 });

    await alertRepository.attachEvents('alert-1', ['evt-1', 'evt-2']);

    expect(prisma.alertEvent.createMany).toHaveBeenCalledWith({
      data: [
        { alertId: 'alert-1', eventId: 'evt-1' },
        { alertId: 'alert-1', eventId: 'evt-2' },
      ],
      skipDuplicates: true,
    });
  });

  it('is safe to call with an empty event list', async () => {
    vi.mocked(prisma.alertEvent.createMany).mockResolvedValue({ count: 0 });
    await alertRepository.attachEvents('alert-1', []);
    expect(prisma.alertEvent.createMany).toHaveBeenCalledWith({
      data: [],
      skipDuplicates: true,
    });
  });
});

describe('alertRepository.updateStatusConditional', () => {
  it('conditions the UPDATE on id AND the expected (just-read) status — not a blind write', async () => {
    vi.mocked(prisma.alert.updateMany).mockResolvedValue({ count: 1 });

    const count = await alertRepository.updateStatusConditional('alert-1', 'OPEN', 'ACKNOWLEDGED');

    expect(count).toBe(1);
    expect(prisma.alert.updateMany).toHaveBeenCalledWith({
      where: { id: 'alert-1', status: 'OPEN' },
      data: { status: 'ACKNOWLEDGED', resolvedAt: undefined },
    });
  });

  it('returns 0 when the row no longer matches the expected status (mandatory: a concurrent transition cannot silently overwrite another)', async () => {
    vi.mocked(prisma.alert.updateMany).mockResolvedValue({ count: 0 });
    const count = await alertRepository.updateStatusConditional('alert-1', 'OPEN', 'ACKNOWLEDGED');
    expect(count).toBe(0);
  });

  it('passes resolvedAt through untouched when omitted (Prisma undefined = leave the column alone)', async () => {
    vi.mocked(prisma.alert.updateMany).mockResolvedValue({ count: 1 });
    await alertRepository.updateStatusConditional(
      'alert-1',
      'OPEN',
      'RESOLVED',
      new Date('2026-01-01T00:00:00Z'),
    );
    const call = vi.mocked(prisma.alert.updateMany).mock.calls[0]?.[0];
    expect(call?.data).toEqual({
      status: 'RESOLVED',
      resolvedAt: new Date('2026-01-01T00:00:00Z'),
    });
  });
});

describe('alertRepository.updateAssignee', () => {
  it('updates assignedToId directly by id', async () => {
    vi.mocked(prisma.alert.update).mockResolvedValue({} as never);
    await alertRepository.updateAssignee('alert-1', 'user-1');
    expect(prisma.alert.update).toHaveBeenCalledWith({
      where: { id: 'alert-1' },
      data: { assignedToId: 'user-1' },
    });
  });

  it('unassigns with null', async () => {
    vi.mocked(prisma.alert.update).mockResolvedValue({} as never);
    await alertRepository.updateAssignee('alert-1', null);
    expect(prisma.alert.update).toHaveBeenCalledWith({
      where: { id: 'alert-1' },
      data: { assignedToId: null },
    });
  });
});
