import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockConnect, mockDisconnect, mockOn } = vi.hoisted(() => ({
  mockConnect: vi.fn(),
  mockDisconnect: vi.fn(),
  mockOn: vi.fn(),
}));

vi.mock('ioredis', () => ({
  // A regular `function`, not an arrow function — see connection.test.ts's
  // identical comment: Vitest 4 constructs this mock with `new`.
  default: vi.fn(function () {
    return {
      connect: mockConnect,
      disconnect: mockDisconnect,
      quit: vi.fn(),
      on: mockOn,
      status: 'wait',
    };
  }),
}));

import { connectRedis, redis } from '../../src/utils/redisClient';

beforeEach(() => {
  vi.clearAllMocks();
  redis.status = 'wait';
});

describe('connectRedis', () => {
  it('resolves normally on a successful connection, without disconnecting', async () => {
    mockConnect.mockResolvedValue(undefined);
    await connectRedis();
    expect(mockDisconnect).not.toHaveBeenCalled();
  });

  it(
    'Phase 9 regression: disconnects immediately when the connection attempt fails, so ' +
      "ioredis's own background reconnection timer can't keep running and later produce a " +
      'second, genuinely unhandled rejection (see docs/architecture.md and the Phase 9 report ' +
      'for the empirical repro this fixes)',
    async () => {
      const connectionError = new Error('Connection is closed.');
      mockConnect.mockRejectedValue(connectionError);

      await expect(connectRedis()).rejects.toBe(connectionError);

      expect(mockDisconnect).toHaveBeenCalledTimes(1);
    },
  );

  it('still rejects with the original error — callers (server.ts) keep their existing fail-fast behavior', async () => {
    const connectionError = new Error('ECONNREFUSED');
    mockConnect.mockRejectedValue(connectionError);
    await expect(connectRedis()).rejects.toThrow('ECONNREFUSED');
  });

  it('is a no-op when already connected or connecting', async () => {
    redis.status = 'ready';
    await connectRedis();
    expect(mockConnect).not.toHaveBeenCalled();

    redis.status = 'connecting';
    await connectRedis();
    expect(mockConnect).not.toHaveBeenCalled();
  });
});
