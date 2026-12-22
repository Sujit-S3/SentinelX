import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/prismaClient', () => ({
  prisma: {
    detectionDispatch: {
      findMany: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
      findUnique: vi.fn(),
    },
  },
}));

import {
  detectionDispatchRepository,
  truncateError,
} from '../../src/repositories/detectionDispatch.repository';
import { prisma } from '../../src/repositories/prismaClient';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('truncateError', () => {
  it('passes short messages through unchanged', () => {
    expect(truncateError(new Error('redis unreachable'))).toBe('redis unreachable');
  });

  it('truncates a message longer than 500 characters', () => {
    const huge = 'x'.repeat(1000);
    const result = truncateError(new Error(huge));
    expect(result.length).toBeLessThan(1000);
    expect(result.endsWith('…')).toBe(true);
  });

  it('stringifies a non-Error thrown value', () => {
    expect(truncateError('a plain string failure')).toBe('a plain string failure');
  });
});

describe('detectionDispatchRepository.claimPending', () => {
  it('returns true when the conditional update matched a row (still PENDING)', async () => {
    vi.mocked(prisma.detectionDispatch.updateMany).mockResolvedValue({ count: 1 });
    const claimed = await detectionDispatchRepository.claimPending('dispatch-1');
    expect(claimed).toBe(true);
    expect(prisma.detectionDispatch.updateMany).toHaveBeenCalledWith({
      where: { id: 'dispatch-1', status: 'PENDING' },
      data: { status: 'PROCESSING' },
    });
  });

  it('returns false when the row was no longer PENDING (already claimed elsewhere) — the mandatory "safe if encountered multiple times" guarantee', async () => {
    vi.mocked(prisma.detectionDispatch.updateMany).mockResolvedValue({ count: 0 });
    const claimed = await detectionDispatchRepository.claimPending('dispatch-1');
    expect(claimed).toBe(false);
  });
});

describe('detectionDispatchRepository.rescheduleIfStillProcessing', () => {
  it('is conditioned on status still being PROCESSING, guarding against clobbering a row that already completed', async () => {
    vi.mocked(prisma.detectionDispatch.updateMany).mockResolvedValue({ count: 0 });
    const applied = await detectionDispatchRepository.rescheduleIfStillProcessing('dispatch-1', {
      status: 'PENDING',
      attempts: 1,
      availableAt: new Date(),
      lastError: 'stale',
    });
    expect(applied).toBe(false);
    expect(prisma.detectionDispatch.updateMany).toHaveBeenCalledWith({
      where: { id: 'dispatch-1', status: 'PROCESSING' },
      data: { status: 'PENDING', attempts: 1, availableAt: expect.any(Date), lastError: 'stale' },
    });
  });
});

describe('detectionDispatchRepository.findDueForDispatch', () => {
  it('queries PENDING rows due now, oldest first', async () => {
    vi.mocked(prisma.detectionDispatch.findMany).mockResolvedValue([]);
    const now = new Date('2026-01-01T00:00:00Z');
    await detectionDispatchRepository.findDueForDispatch(now, 50);
    expect(prisma.detectionDispatch.findMany).toHaveBeenCalledWith({
      where: { status: 'PENDING', availableAt: { lte: now } },
      orderBy: { availableAt: 'asc' },
      take: 50,
    });
  });
});

describe('detectionDispatchRepository.findStaleProcessing', () => {
  it('queries PROCESSING rows not updated since the staleness cutoff', async () => {
    vi.mocked(prisma.detectionDispatch.findMany).mockResolvedValue([]);
    const staleBefore = new Date('2026-01-01T00:00:00Z');
    await detectionDispatchRepository.findStaleProcessing(staleBefore, 50);
    expect(prisma.detectionDispatch.findMany).toHaveBeenCalledWith({
      where: { status: 'PROCESSING', updatedAt: { lt: staleBefore } },
      orderBy: { updatedAt: 'asc' },
      take: 50,
    });
  });
});

describe('detectionDispatchRepository.markCompletedByEventId', () => {
  it('sets status COMPLETED and stamps processedAt, keyed by eventId', async () => {
    vi.mocked(prisma.detectionDispatch.update).mockResolvedValue({} as never);
    await detectionDispatchRepository.markCompletedByEventId('evt-1');
    const call = vi.mocked(prisma.detectionDispatch.update).mock.calls[0]?.[0];
    expect(call?.where).toEqual({ eventId: 'evt-1' });
    expect(call?.data).toMatchObject({ status: 'COMPLETED' });
    expect(call?.data.processedAt).toBeInstanceOf(Date);
  });

  it('is safe to call more than once for the same event (test: worker remains idempotent)', async () => {
    vi.mocked(prisma.detectionDispatch.update).mockResolvedValue({} as never);
    await detectionDispatchRepository.markCompletedByEventId('evt-1');
    await detectionDispatchRepository.markCompletedByEventId('evt-1');
    expect(prisma.detectionDispatch.update).toHaveBeenCalledTimes(2);
    // Both calls target the same unique row — never a duplicate insert.
    for (const call of vi.mocked(prisma.detectionDispatch.update).mock.calls) {
      expect(call[0]?.where).toEqual({ eventId: 'evt-1' });
    }
  });
});

describe('detectionDispatchRepository.reschedule', () => {
  it('never deletes — a permanently FAILED dispatch is retained, not removed (test: failed dispatch remains observable)', async () => {
    vi.mocked(prisma.detectionDispatch.update).mockResolvedValue({} as never);
    await detectionDispatchRepository.reschedule('dispatch-1', {
      status: 'FAILED',
      attempts: 5,
      availableAt: new Date(),
      lastError: 'exhausted retries',
    });
    expect(prisma.detectionDispatch.update).toHaveBeenCalledWith({
      where: { id: 'dispatch-1' },
      data: {
        status: 'FAILED',
        attempts: 5,
        availableAt: expect.any(Date),
        lastError: 'exhausted retries',
      },
    });
  });
});
