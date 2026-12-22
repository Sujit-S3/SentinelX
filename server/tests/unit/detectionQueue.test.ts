import { beforeEach, describe, expect, it, vi } from 'vitest';

const addMock = vi.fn();
const closeMock = vi.fn();

vi.mock('bullmq', () => ({
  // A regular `function`, not an arrow function — see connection.test.ts's
  // identical comment: Vitest 4 constructs this mock with `new` (BullMQ's
  // Queue is a class).
  Queue: vi.fn().mockImplementation(function () {
    return { add: addMock, close: closeMock };
  }),
}));

vi.mock('../../src/jobs/connection', () => ({
  createBullMQConnection: vi.fn().mockReturnValue({}),
}));

import {
  closeDetectionQueue,
  DETECTION_QUEUE_NAME,
  enqueueDetectionJob,
} from '../../src/jobs/detectionQueue';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('DETECTION_QUEUE_NAME', () => {
  it(
    "contains no colon — a live-infrastructure regression: BullMQ's real Queue/Worker constructors " +
      'throw "Queue name cannot contain :" for a name like the previous "sentinelx:detection", which this ' +
      "file's own mocked bullmq never caught since it never runs BullMQ's actual validation (see docs/ " +
      'architecture.md and the Phase 11 live-integration report)',
    () => {
      expect(DETECTION_QUEUE_NAME).not.toContain(':');
    },
  );
});

describe('enqueueDetectionJob', () => {
  it('adds a job with a deterministic id derived from the event id', async () => {
    addMock.mockResolvedValue(undefined);
    await enqueueDetectionJob('evt-123');
    expect(addMock).toHaveBeenCalledWith(
      'detect',
      { eventId: 'evt-123' },
      { jobId: 'detect-evt-123' },
    );
  });

  it(
    "never uses a colon in the job id — a live-infrastructure regression: BullMQ's real Queue " +
      'rejects a custom id with "Custom Id cannot contain :" for an id like the previous ' +
      "`detect:${eventId}`, which this file's mocked bullmq never caught",
    async () => {
      addMock.mockResolvedValue(undefined);
      await enqueueDetectionJob('evt-colon-check');
      const [, , opts] = addMock.mock.calls.at(-1) as [unknown, unknown, { jobId: string }];
      expect(opts.jobId).not.toContain(':');
    },
  );

  it('throws on a queue failure — jobs/detectionDispatcher.ts is the only caller as of the Phase 5 reliability remediation, and needs to know whether the enqueue actually succeeded in order to correctly update the durable DetectionDispatch row', async () => {
    addMock.mockRejectedValue(new Error('redis unreachable'));
    await expect(enqueueDetectionJob('evt-456')).rejects.toThrow('redis unreachable');
  });

  it('two enqueue calls for the same event id both use the same deterministic job id', async () => {
    addMock.mockResolvedValue(undefined);
    await enqueueDetectionJob('evt-789');
    await enqueueDetectionJob('evt-789');
    expect(addMock).toHaveBeenNthCalledWith(
      1,
      'detect',
      { eventId: 'evt-789' },
      { jobId: 'detect-evt-789' },
    );
    expect(addMock).toHaveBeenNthCalledWith(
      2,
      'detect',
      { eventId: 'evt-789' },
      { jobId: 'detect-evt-789' },
    );
  });

  it('closeDetectionQueue closes the underlying BullMQ queue', async () => {
    addMock.mockResolvedValue(undefined);
    await enqueueDetectionJob('evt-close-test'); // ensures the queue singleton has been created
    await closeDetectionQueue();
    expect(closeMock).toHaveBeenCalled();
  });
});
