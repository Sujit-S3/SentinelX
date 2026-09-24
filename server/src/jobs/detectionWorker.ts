import type { Job } from 'bullmq';
import { Worker } from 'bullmq';
import { config } from '../config';
import { runDetectionForEvent } from '../detection/orchestrator';
import { detectionDispatchRepository } from '../repositories/detectionDispatch.repository';
import { logger } from '../utils/logger';
import { createBullMQConnection } from './connection';
import { recordDispatchFailure } from './detectionDispatcher';
import { DETECTION_QUEUE_NAME, type DetectionJobData } from './detectionQueue';

let worker: Worker<DetectionJobData> | undefined;

/**
 * Extracted as a standalone, exported function (rather than inline in
 * `new Worker(...)`) so it's directly unit-testable without mocking
 * BullMQ's Worker class — see tests/unit/detectionWorker.test.ts.
 *
 * The handler itself never throws for a detector's own failure —
 * runDetectionForEvent isolates that per-detector (see detection/
 * orchestrator.ts). A thrown error here means the *job* itself failed
 * (e.g. the event couldn't be loaded) — the DetectionDispatch row (looked
 * up by eventId, since BullMQ jobs use a single attempt now and carry no
 * dispatch-specific data) is what decides whether that's retried, per the
 * dispatcher's single bounded-retry ladder (jobs/detectionDispatcher.ts).
 * The job is still rethrown afterward so BullMQ's own 'failed' event/log
 * line reflects it too — that rethrow does not trigger a BullMQ retry
 * (attempts: 1), it's purely for observability.
 *
 * Idempotent by construction: markCompletedByEventId and
 * recordDispatchFailure both update the dispatch row by its (unique)
 * eventId/id rather than inserting anything, so processing the same event
 * more than once (e.g. a reclaimed-stale row whose original job actually
 * still completes) never produces a duplicate row or a duplicate detection
 * result — and runDetectionForEvent's own downstream effects are
 * independently idempotent too (BullMQ's deterministic job id, Alert
 * .dedupeKey — see docs/architecture.md).
 */
export async function processDetectionJob(job: Job<DetectionJobData>): Promise<void> {
  const start = Date.now();
  logger.info({ jobId: job.id, eventId: job.data.eventId }, 'Detection job started');
  try {
    await runDetectionForEvent(job.data.eventId);
    await detectionDispatchRepository.markCompletedByEventId(job.data.eventId);
    logger.info(
      { jobId: job.id, eventId: job.data.eventId, durationMs: Date.now() - start },
      'Detection job completed',
    );
  } catch (err) {
    const dispatch = await detectionDispatchRepository.findByEventId(job.data.eventId);
    if (dispatch) {
      await recordDispatchFailure(dispatch, err);
    } else {
      // Shouldn't happen — every SecurityEvent gets a dispatch row in the
      // same transaction as its creation (see securityEventRepository
      // .create) — but never silently drop the failure if it somehow does.
      logger.error(
        { jobId: job.id, eventId: job.data.eventId },
        'Detection job failed and no DetectionDispatch row was found for its event',
      );
    }
    throw err;
  }
}

/**
 * Runs in the same process as the HTTP server for this phase (see
 * server.ts) — a separate worker process/deployment is a reasonable future
 * step (e.g. when Dockerizing) but isn't needed to demonstrate the
 * architecture correctly, and no Docker/CI work is in scope for Phase 5.
 */
export function startDetectionWorker(): Worker<DetectionJobData> {
  if (worker) return worker;

  worker = new Worker<DetectionJobData>(DETECTION_QUEUE_NAME, processDetectionJob, {
    connection: createBullMQConnection(),
    concurrency: config.detection.workerConcurrency,
  });

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, eventId: job?.data.eventId, err }, 'Detection job failed');
  });

  return worker;
}

export async function stopDetectionWorker(): Promise<void> {
  if (worker) {
    await worker.close();
    worker = undefined;
  }
}
