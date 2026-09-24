import type { DetectionDispatch } from '@prisma/client';
import type { Job } from 'bullmq';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/detection/orchestrator');
vi.mock('../../src/repositories/detectionDispatch.repository');
vi.mock('../../src/jobs/detectionDispatcher');

import { runDetectionForEvent } from '../../src/detection/orchestrator';
import { recordDispatchFailure } from '../../src/jobs/detectionDispatcher';
import type { DetectionJobData } from '../../src/jobs/detectionQueue';
import { processDetectionJob } from '../../src/jobs/detectionWorker';
import { detectionDispatchRepository } from '../../src/repositories/detectionDispatch.repository';

function makeJob(eventId = 'evt-1'): Job<DetectionJobData> {
  return { id: `detect:${eventId}`, data: { eventId } } as Job<DetectionJobData>;
}

function makeDispatch(overrides: Partial<DetectionDispatch> = {}): DetectionDispatch {
  return {
    id: 'dispatch-1',
    eventId: 'evt-1',
    status: 'PROCESSING',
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

describe('processDetectionJob', () => {
  it('marks the dispatch COMPLETED after a successful detection run', async () => {
    vi.mocked(runDetectionForEvent).mockResolvedValue(undefined);
    vi.mocked(detectionDispatchRepository.markCompletedByEventId).mockResolvedValue({} as never);

    await processDetectionJob(makeJob('evt-1'));

    expect(runDetectionForEvent).toHaveBeenCalledWith('evt-1');
    expect(detectionDispatchRepository.markCompletedByEventId).toHaveBeenCalledWith('evt-1');
  });

  it('is safe to run for the same event twice — test: worker remains idempotent', async () => {
    vi.mocked(runDetectionForEvent).mockResolvedValue(undefined);
    vi.mocked(detectionDispatchRepository.markCompletedByEventId).mockResolvedValue({} as never);

    await processDetectionJob(makeJob('evt-1'));
    await processDetectionJob(makeJob('evt-1'));

    // Both runs complete cleanly and both mark the same (unique-by-eventId)
    // row COMPLETED — never a duplicate row, never a thrown error from
    // running detection "again" for the same event.
    expect(runDetectionForEvent).toHaveBeenCalledTimes(2);
    expect(detectionDispatchRepository.markCompletedByEventId).toHaveBeenCalledTimes(2);
  });

  it('looks up the dispatch by eventId and records the failure, then rethrows, when detection itself fails', async () => {
    const err = new Error('event not found');
    vi.mocked(runDetectionForEvent).mockRejectedValue(err);
    const dispatch = makeDispatch();
    vi.mocked(detectionDispatchRepository.findByEventId).mockResolvedValue(dispatch);

    await expect(processDetectionJob(makeJob('evt-1'))).rejects.toBe(err);

    expect(detectionDispatchRepository.findByEventId).toHaveBeenCalledWith('evt-1');
    expect(recordDispatchFailure).toHaveBeenCalledWith(dispatch, err);
  });

  it('still rethrows even if no dispatch row is found for the event (defensive — logged, not silently dropped)', async () => {
    const err = new Error('event not found');
    vi.mocked(runDetectionForEvent).mockRejectedValue(err);
    vi.mocked(detectionDispatchRepository.findByEventId).mockResolvedValue(null);

    await expect(processDetectionJob(makeJob('evt-1'))).rejects.toBe(err);
    expect(recordDispatchFailure).not.toHaveBeenCalled();
  });

  it('does not mark the dispatch COMPLETED when detection fails', async () => {
    vi.mocked(runDetectionForEvent).mockRejectedValue(new Error('boom'));
    vi.mocked(detectionDispatchRepository.findByEventId).mockResolvedValue(makeDispatch());

    await expect(processDetectionJob(makeJob('evt-1'))).rejects.toThrow('boom');

    expect(detectionDispatchRepository.markCompletedByEventId).not.toHaveBeenCalled();
  });
});
