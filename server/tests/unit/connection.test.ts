import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockOn, MockIORedis } = vi.hoisted(() => {
  const mockOn = vi.fn();
  // A regular `function`, not an arrow function: Vitest 4 constructs this
  // mock with `new` (ioredis's default export is a class), and arrow
  // functions have no [[Construct]] — Vitest 3 tolerated this loosely;
  // Vitest 4 enforces real constructor semantics on its mocks.
  const MockIORedis = vi.fn(function (_url?: string, _options?: Record<string, unknown>) {
    return { on: mockOn };
  });
  return { mockOn, MockIORedis };
});

vi.mock('ioredis', () => ({ default: MockIORedis }));

import { createBullMQConnection } from '../../src/jobs/connection';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('createBullMQConnection', () => {
  it('constructs with maxRetriesPerRequest: null, as BullMQ requires', () => {
    createBullMQConnection();
    const options = MockIORedis.mock.calls[0]?.[1] as { maxRetriesPerRequest: unknown } | undefined;
    expect(options?.maxRetriesPerRequest).toBeNull();
  });

  it('registers an error listener — a connection with none makes Node treat a Redis-unreachable error as an uncaught exception (Phase 9 regression: this was previously missing and crashed the process on startup)', () => {
    createBullMQConnection();
    expect(mockOn).toHaveBeenCalledWith('error', expect.any(Function));
  });

  it('the error listener logs rather than throwing or rejecting', () => {
    createBullMQConnection();
    const errorHandler = mockOn.mock.calls.find((call) => call[0] === 'error')?.[1] as (
      err: unknown,
    ) => void;
    expect(() => errorHandler(new Error('ECONNREFUSED'))).not.toThrow();
  });

  it('every call gets its own connection (Worker and Queue must not share one)', () => {
    createBullMQConnection();
    createBullMQConnection();
    expect(MockIORedis).toHaveBeenCalledTimes(2);
  });
});
