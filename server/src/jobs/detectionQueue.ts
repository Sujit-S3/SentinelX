import { Queue } from 'bullmq';
import { createBullMQConnection } from './connection';

// BullMQ rejects a colon anywhere in a queue name ("Queue name cannot
// contain :") since it uses colons itself to build the queue's Redis key
// namespace — a hyphen gets the same human-readable namespacing without
// tripping that check.
export const DETECTION_QUEUE_NAME = 'sentinelx-detection';

export interface DetectionJobData {
  eventId: string;
}

let queue: Queue<DetectionJobData> | undefined;

function getDetectionQueue(): Queue<DetectionJobData> {
  queue ??= new Queue<DetectionJobData>(DETECTION_QUEUE_NAME, {
    connection: createBullMQConnection(),
    defaultJobOptions: {
      // A single attempt: DetectionDispatch (jobs/detectionDispatcher.ts)
      // is the sole retry authority as of the Phase 5 reliability
      // remediation, with its own bounded attempts/backoff. Stacking a
      // second, independent BullMQ-level retry on top would mean two
      // uncoordinated retry ladders for the same underlying failure —
      // exactly the complexity the remediation is meant to remove.
      attempts: 1,
      // Bounds Redis memory — without this BullMQ keeps every completed/
      // failed job's data forever.
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 1000 },
    },
  });
  return queue;
}

/**
 * Throws on failure — unlike Phase 5's original best-effort version, this
 * is now called exclusively by jobs/detectionDispatcher.ts, which needs to
 * know whether the enqueue actually succeeded in order to correctly update
 * the durable DetectionDispatch row (the thing that's actually best-effort
 * now is *that* row's fast-path dispatch attempt, not this low-level call —
 * see dispatchImmediately in detectionDispatcher.ts).
 *
 * Job ID is deterministic (the event's own id), so a retried or duplicate
 * enqueue call for the same event collapses into the same BullMQ job
 * instead of creating a second one — the first of two idempotency layers
 * in this system (the second is Alert.dedupeKey; see services/
 * alert.service.ts).
 */
export async function enqueueDetectionJob(eventId: string): Promise<void> {
  const detectionQueue = getDetectionQueue();
  // Same colon restriction as the queue name above, but for BullMQ's
  // "custom Id" (job id) validation specifically ("Custom Id cannot
  // contain :") — found live when a real dispatch attempt threw here.
  await detectionQueue.add('detect', { eventId }, { jobId: `detect-${eventId}` });
}

export async function closeDetectionQueue(): Promise<void> {
  if (queue) {
    await queue.close();
    queue = undefined;
  }
}
