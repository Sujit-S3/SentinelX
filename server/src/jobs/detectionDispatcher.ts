import type { DetectionDispatch, DetectionDispatchStatus } from '@prisma/client';
import { config } from '../config';
import {
  detectionDispatchRepository,
  truncateError,
} from '../repositories/detectionDispatch.repository';
import { logger } from '../utils/logger';
import { enqueueDetectionJob } from './detectionQueue';

type DispatchLike = Pick<DetectionDispatch, 'id' | 'eventId' | 'attempts'>;

interface FailureOutcome {
  status: DetectionDispatchStatus;
  attempts: number;
  availableAt: Date;
  lastError: string;
  permanent: boolean;
}

function computeBackoffMs(attempts: number): number {
  const { baseBackoffMs, maxBackoffMs } = config.detection.dispatch;
  return Math.min(baseBackoffMs * 2 ** (attempts - 1), maxBackoffMs);
}

/**
 * One bounded-retry ladder, shared by every failure path (fast-path
 * enqueue failure, recovery-sweep enqueue failure, worker job failure,
 * stale-PROCESSING reclaim) — this is what "do not create an infinite
 * retry loop" actually means here: attempts always increments and is
 * always checked against the configured max, regardless of *which* path
 * produced the failure. A row that keeps going stale without ever
 * successfully completing still counts toward, and eventually exhausts,
 * the same budget as a row that keeps failing to enqueue.
 */
function computeFailureOutcome(attempts: number, err: unknown): FailureOutcome {
  const nextAttempts = attempts + 1;
  const permanent = nextAttempts >= config.detection.dispatch.maxAttempts;
  return {
    status: permanent ? 'FAILED' : 'PENDING',
    attempts: nextAttempts,
    availableAt: new Date(Date.now() + computeBackoffMs(nextAttempts)),
    lastError: truncateError(err),
    permanent,
  };
}

function logFailureOutcome(dispatch: DispatchLike, outcome: FailureOutcome): void {
  if (outcome.permanent) {
    logger.error(
      {
        dispatchId: dispatch.id,
        eventId: dispatch.eventId,
        attempts: outcome.attempts,
        lastError: outcome.lastError,
      },
      'Detection dispatch permanently failed after exhausting retries — event was never eligible for detection processing',
    );
  } else {
    logger.warn(
      {
        dispatchId: dispatch.id,
        eventId: dispatch.eventId,
        attempts: outcome.attempts,
        availableAt: outcome.availableAt,
        lastError: outcome.lastError,
      },
      'Detection dispatch failed; scheduled for retry',
    );
  }
}

/**
 * Unconditional reschedule — used where the caller already exclusively
 * owns the row at this point (it just won the PENDING->PROCESSING claim
 * itself, or is the worker reporting the outcome of the one BullMQ job it
 * ran for this event). Never deletes the row; a permanently-failed
 * dispatch stays FAILED and visible, never silently discarded along with
 * the fact that detection never ran for its event.
 */
export async function recordDispatchFailure(dispatch: DispatchLike, err: unknown): Promise<void> {
  const outcome = computeFailureOutcome(dispatch.attempts, err);
  // Only forward the fields Prisma's DetectionDispatch model actually has —
  // `outcome.permanent` exists solely for logFailureOutcome's branching
  // below and isn't a real column; passing the whole object through threw
  // a live PrismaClientValidationError ("Unknown argument `permanent`")
  // that no mocked test caught, since mocks never validate against the
  // real schema.
  const { status, attempts, availableAt, lastError } = outcome;
  await detectionDispatchRepository.reschedule(dispatch.id, {
    status,
    attempts,
    availableAt,
    lastError,
  });
  logFailureOutcome(dispatch, outcome);
}

/**
 * Same retry-budget logic as recordDispatchFailure, but via the
 * conditional rescheduleIfStillProcessing — guards against clobbering a
 * row that legitimately completed (or was already reclaimed) in the
 * narrow window between the staleness query and this write. Returns
 * whether the reclaim actually applied, purely for the caller's own
 * logging/counting.
 */
async function reclaimStaleDispatch(dispatch: DispatchLike): Promise<boolean> {
  const outcome = computeFailureOutcome(
    dispatch.attempts,
    new Error('Dispatch stuck in PROCESSING past the staleness threshold (job likely lost)'),
  );
  const { status, attempts, availableAt, lastError } = outcome;
  const reclaimed = await detectionDispatchRepository.rescheduleIfStillProcessing(dispatch.id, {
    status,
    attempts,
    availableAt,
    lastError,
  });
  if (reclaimed) {
    logFailureOutcome(dispatch, outcome);
  }
  return reclaimed;
}

/**
 * Atomically claims the row (PENDING -> PROCESSING) before doing anything
 * else — if the claim fails, another attempt (the fast path or a sweep)
 * already owns this record, so this call is a safe no-op. This is what
 * makes it safe for the same dispatch record to be encountered multiple
 * times, per the reliability remediation's explicit requirement.
 */
async function attemptDispatch(dispatch: DispatchLike): Promise<void> {
  const claimed = await detectionDispatchRepository.claimPending(dispatch.id);
  if (!claimed) return;

  try {
    await enqueueDetectionJob(dispatch.eventId);
    logger.info(
      { dispatchId: dispatch.id, eventId: dispatch.eventId, jobId: `detect-${dispatch.eventId}` },
      'Detection dispatch enqueued',
    );
  } catch (err) {
    await recordDispatchFailure(dispatch, err);
  }
}

/**
 * Called immediately after a SecurityEvent + DetectionDispatch commit — a
 * low-latency optimization, not the durability guarantee itself (that's
 * `recoverPendingDispatches` below, which will pick this row up on its own
 * schedule regardless of whether this call succeeds). Never throws: any
 * failure here just leaves the row PENDING (or, via recordDispatchFailure,
 * PENDING-with-backoff) for the recovery loop.
 */
export async function dispatchImmediately(dispatch: DispatchLike): Promise<void> {
  try {
    await attemptDispatch(dispatch);
  } catch (err) {
    logger.error(
      { err, dispatchId: dispatch.id, eventId: dispatch.eventId },
      'Unexpected error during immediate detection dispatch — the dispatch record remains pending for recovery',
    );
  }
}

/**
 * The durability guarantee: periodically (see startDetectionDispatcher)
 * reclaims dispatch records stuck in PROCESSING past the staleness
 * threshold, then attempts every PENDING record that is now due. Bounded
 * per sweep by `config.detection.dispatch.batchSize` — a batch, not an
 * unbounded scan — so a large backlog is drained over several sweeps
 * rather than in one large query.
 */
export async function recoverPendingDispatches(): Promise<void> {
  const now = new Date();
  const { batchSize, staleProcessingMs } = config.detection.dispatch;
  const staleBefore = new Date(now.getTime() - staleProcessingMs);

  const stale = await detectionDispatchRepository.findStaleProcessing(staleBefore, batchSize);
  for (const dispatch of stale) {
    await reclaimStaleDispatch(dispatch);
  }

  const due = await detectionDispatchRepository.findDueForDispatch(now, batchSize);
  for (const dispatch of due) {
    await attemptDispatch(dispatch);
  }
}

let intervalHandle: NodeJS.Timeout | undefined;
let sweepInFlight = false;

/**
 * A simple in-process interval, not a distributed scheduler — matches the
 * existing decision (Phase 5) to run the detection worker in the same
 * process as the API for this phase; a separate deployment is future
 * scope. Overlap-safe: if a sweep is still running when the next tick
 * fires, the tick is skipped rather than starting a second concurrent
 * sweep (the atomic claim in attemptDispatch is already safe under
 * overlap regardless, but skipping avoids piling up redundant queries).
 */
export function startDetectionDispatcher(): void {
  if (intervalHandle) return;

  intervalHandle = setInterval(() => {
    if (sweepInFlight) return;
    sweepInFlight = true;
    void recoverPendingDispatches()
      .catch((err: unknown) => {
        logger.error({ err }, 'Detection dispatch recovery sweep failed');
      })
      .finally(() => {
        sweepInFlight = false;
      });
  }, config.detection.dispatch.pollIntervalMs);
  intervalHandle.unref();
}

export function stopDetectionDispatcher(): void {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = undefined;
  }
}
