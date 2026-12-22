import type { DetectionDispatch } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/detectionDispatch.repository', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../src/repositories/detectionDispatch.repository')>();
  return {
    ...actual,
    detectionDispatchRepository: {
      findDueForDispatch: vi.fn(),
      findStaleProcessing: vi.fn(),
      claimPending: vi.fn(),
      rescheduleIfStillProcessing: vi.fn(),
      reschedule: vi.fn(),
      markCompletedByEventId: vi.fn(),
      findByEventId: vi.fn(),
    },
  };
});
vi.mock('../../src/jobs/detectionQueue');

import {
  dispatchImmediately,
  recoverPendingDispatches,
  recordDispatchFailure,
} from '../../src/jobs/detectionDispatcher';
import { enqueueDetectionJob } from '../../src/jobs/detectionQueue';
import { detectionDispatchRepository } from '../../src/repositories/detectionDispatch.repository';

function makeDispatch(overrides: Partial<DetectionDispatch> = {}): DetectionDispatch {
  return {
    id: 'dispatch-1',
    eventId: 'evt-1',
    status: 'PENDING',
    attempts: 0,
    availableAt: new Date(),
    processedAt: null,
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('dispatchImmediately (fast path)', () => {
  it('claims the row then enqueues — test: dispatcher enqueues a deterministic BullMQ job', async () => {
    vi.mocked(detectionDispatchRepository.claimPending).mockResolvedValue(true);
    vi.mocked(enqueueDetectionJob).mockResolvedValue(undefined);

    await dispatchImmediately(makeDispatch());

    expect(detectionDispatchRepository.claimPending).toHaveBeenCalledWith('dispatch-1');
    expect(enqueueDetectionJob).toHaveBeenCalledWith('evt-1');
  });

  it('never calls enqueue if the claim fails — test: duplicate dispatch does not create a duplicate job', async () => {
    vi.mocked(detectionDispatchRepository.claimPending).mockResolvedValue(false);

    await dispatchImmediately(makeDispatch());

    expect(enqueueDetectionJob).not.toHaveBeenCalled();
  });

  it('reschedules for retry (does not throw) when the claim succeeds but enqueue fails — test: Redis unavailable after DB commit leaves the dispatch pending', async () => {
    vi.mocked(detectionDispatchRepository.claimPending).mockResolvedValue(true);
    vi.mocked(enqueueDetectionJob).mockRejectedValue(new Error('redis unreachable'));
    vi.mocked(detectionDispatchRepository.reschedule).mockResolvedValue({} as never);

    await expect(dispatchImmediately(makeDispatch({ attempts: 0 }))).resolves.toBeUndefined();

    const call = vi.mocked(detectionDispatchRepository.reschedule).mock.calls[0];
    expect(call?.[0]).toBe('dispatch-1');
    expect(call?.[1]).toMatchObject({
      status: 'PENDING',
      attempts: 1,
      lastError: 'redis unreachable',
    });
  });

  it('never throws even if claimPending itself throws — the fast path is purely an optimization', async () => {
    vi.mocked(detectionDispatchRepository.claimPending).mockRejectedValue(new Error('db hiccup'));
    await expect(dispatchImmediately(makeDispatch())).resolves.toBeUndefined();
  });
});

describe('recordDispatchFailure — retry/backoff and max-attempts', () => {
  it('schedules a retry with exponential backoff while attempts remain', async () => {
    vi.mocked(detectionDispatchRepository.reschedule).mockResolvedValue({} as never);
    const before = Date.now();

    await recordDispatchFailure(makeDispatch({ attempts: 0 }), new Error('boom'));
    const firstDelay =
      (vi.mocked(detectionDispatchRepository.reschedule).mock.calls[0]?.[1].availableAt.getTime() ??
        0) - before;

    vi.mocked(detectionDispatchRepository.reschedule).mockClear();
    await recordDispatchFailure(makeDispatch({ attempts: 1 }), new Error('boom again'));
    const secondDelay =
      (vi.mocked(detectionDispatchRepository.reschedule).mock.calls[0]?.[1].availableAt.getTime() ??
        0) - before;

    // attempt 1 -> base backoff (~2000ms default); attempt 2 -> ~2x that.
    // Generous tolerance around real Date.now() timing, tight enough to
    // confirm genuine exponential growth rather than a flat/linear delay.
    expect(firstDelay).toBeGreaterThan(1500);
    expect(firstDelay).toBeLessThan(2600);
    expect(secondDelay).toBeGreaterThan(firstDelay * 1.5);
  });

  it('stays PENDING (not FAILED) while attempts remain under the configured maximum (default 5)', async () => {
    vi.mocked(detectionDispatchRepository.reschedule).mockResolvedValue({} as never);
    await recordDispatchFailure(makeDispatch({ attempts: 3 }), new Error('boom')); // -> attempts 4, still < 5
    const patch = vi.mocked(detectionDispatchRepository.reschedule).mock.calls[0]?.[1];
    expect(patch?.status).toBe('PENDING');
    expect(patch?.attempts).toBe(4);
  });

  it('transitions to FAILED once attempts reaches the configured maximum — test: maximum attempts handled', async () => {
    vi.mocked(detectionDispatchRepository.reschedule).mockResolvedValue({} as never);
    await recordDispatchFailure(makeDispatch({ attempts: 4 }), new Error('boom')); // -> attempts 5 == max
    const patch = vi.mocked(detectionDispatchRepository.reschedule).mock.calls[0]?.[1];
    expect(patch?.status).toBe('FAILED');
    expect(patch?.attempts).toBe(5);
  });

  it('never deletes the row on permanent failure — test: failed dispatch remains observable', async () => {
    vi.mocked(detectionDispatchRepository.reschedule).mockResolvedValue({} as never);
    await recordDispatchFailure(makeDispatch({ attempts: 10 }), new Error('boom'));
    // reschedule (an UPDATE) is the only repository call made — nothing in
    // this module ever calls a delete.
    expect(detectionDispatchRepository.reschedule).toHaveBeenCalledTimes(1);
  });

  it(
    'never forwards its internal "permanent" flag to the repository — a live-infrastructure ' +
      "regression: `permanent` isn't a real DetectionDispatch column, so passing the whole " +
      'computeFailureOutcome() object straight through threw a live PrismaClientValidationError ' +
      '("Unknown argument `permanent`") that this mocked repository never caught',
    async () => {
      vi.mocked(detectionDispatchRepository.reschedule).mockResolvedValue({} as never);
      await recordDispatchFailure(makeDispatch({ attempts: 10 }), new Error('boom'));
      const patch = vi.mocked(detectionDispatchRepository.reschedule).mock.calls[0]?.[1];
      expect(patch).not.toHaveProperty('permanent');
    },
  );
});

describe('recoverPendingDispatches — the recovery/dispatcher sweep', () => {
  it('finds and attempts every due PENDING dispatch — test: dispatcher finds pending dispatch', async () => {
    const due = [
      makeDispatch({ id: 'd1', eventId: 'evt-1' }),
      makeDispatch({ id: 'd2', eventId: 'evt-2' }),
    ];
    vi.mocked(detectionDispatchRepository.findStaleProcessing).mockResolvedValue([]);
    vi.mocked(detectionDispatchRepository.findDueForDispatch).mockResolvedValue(due);
    vi.mocked(detectionDispatchRepository.claimPending).mockResolvedValue(true);
    vi.mocked(enqueueDetectionJob).mockResolvedValue(undefined);

    await recoverPendingDispatches();

    expect(enqueueDetectionJob).toHaveBeenCalledWith('evt-1');
    expect(enqueueDetectionJob).toHaveBeenCalledWith('evt-2');
    expect(enqueueDetectionJob).toHaveBeenCalledTimes(2);
  });

  it('reclaims stale PROCESSING rows (incrementing attempts) before sweeping PENDING rows', async () => {
    const stale = makeDispatch({
      id: 'd-stale',
      eventId: 'evt-stale',
      status: 'PROCESSING',
      attempts: 1,
    });
    vi.mocked(detectionDispatchRepository.findStaleProcessing).mockResolvedValue([stale]);
    vi.mocked(detectionDispatchRepository.findDueForDispatch).mockResolvedValue([]);
    vi.mocked(detectionDispatchRepository.rescheduleIfStillProcessing).mockResolvedValue(true);

    await recoverPendingDispatches();

    const call = vi.mocked(detectionDispatchRepository.rescheduleIfStillProcessing).mock.calls[0];
    expect(call?.[0]).toBe('d-stale');
    expect(call?.[1]).toMatchObject({ status: 'PENDING', attempts: 2 });
  });

  it('a stale row that has already exhausted its attempts is reclaimed to FAILED, not PENDING', async () => {
    const stale = makeDispatch({
      id: 'd-stale',
      eventId: 'evt-stale',
      status: 'PROCESSING',
      attempts: 4,
    });
    vi.mocked(detectionDispatchRepository.findStaleProcessing).mockResolvedValue([stale]);
    vi.mocked(detectionDispatchRepository.findDueForDispatch).mockResolvedValue([]);
    vi.mocked(detectionDispatchRepository.rescheduleIfStillProcessing).mockResolvedValue(true);

    await recoverPendingDispatches();

    const patch = vi.mocked(detectionDispatchRepository.rescheduleIfStillProcessing).mock
      .calls[0]?.[1];
    expect(patch?.status).toBe('FAILED');
  });

  it('the stale-reclaim path also never forwards the internal "permanent" flag to the repository', async () => {
    const stale = makeDispatch({
      id: 'd-stale',
      eventId: 'evt-stale',
      status: 'PROCESSING',
      attempts: 4,
    });
    vi.mocked(detectionDispatchRepository.findStaleProcessing).mockResolvedValue([stale]);
    vi.mocked(detectionDispatchRepository.findDueForDispatch).mockResolvedValue([]);
    vi.mocked(detectionDispatchRepository.rescheduleIfStillProcessing).mockResolvedValue(true);

    await recoverPendingDispatches();

    const patch = vi.mocked(detectionDispatchRepository.rescheduleIfStillProcessing).mock
      .calls[0]?.[1];
    expect(patch).not.toHaveProperty('permanent');
  });

  it('does not double-process a row the claim step reports as already taken — test: dispatcher is safe if the same dispatch record is encountered multiple times', async () => {
    const dispatch = makeDispatch();
    vi.mocked(detectionDispatchRepository.findStaleProcessing).mockResolvedValue([]);
    vi.mocked(detectionDispatchRepository.findDueForDispatch).mockResolvedValue([dispatch]);
    // Simulates the fast path having already claimed it a moment earlier.
    vi.mocked(detectionDispatchRepository.claimPending).mockResolvedValue(false);

    await recoverPendingDispatches();

    expect(enqueueDetectionJob).not.toHaveBeenCalled();
  });
});
