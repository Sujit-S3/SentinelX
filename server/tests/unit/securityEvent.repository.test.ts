import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/prismaClient', () => ({
  prisma: {
    securityEvent: { create: vi.fn() },
  },
}));

import { securityEventRepository } from '../../src/repositories/securityEvent.repository';
import { prisma } from '../../src/repositories/prismaClient';

const BASE_INPUT = {
  type: 'LOGIN_FAILURE' as const,
  severity: 'LOW' as const,
  sourceIp: '203.0.113.7',
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('securityEventRepository.create — atomic SecurityEvent + DetectionDispatch (Issue 1 remediation)', () => {
  it('creates the SecurityEvent and its DetectionDispatch in a single nested Prisma call (test: commit atomically)', async () => {
    vi.mocked(prisma.securityEvent.create).mockResolvedValue({
      id: 'evt-1',
      ...BASE_INPUT,
      sourceReportedSeverity: null,
      userId: null,
      userAgent: null,
      metadata: {},
      geoCountry: null,
      geoCity: null,
      createdAt: new Date(),
      detectionDispatch: {
        id: 'dispatch-1',
        eventId: 'evt-1',
        status: 'PENDING',
        attempts: 0,
        availableAt: new Date(),
        processedAt: null,
        lastError: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    } as never);

    const result = await securityEventRepository.create(BASE_INPUT);

    // Exactly one underlying write — there is no second call that could
    // ever create a SecurityEvent without its DetectionDispatch (or vice
    // versa): Prisma's nested `create` is transactional by construction.
    expect(prisma.securityEvent.create).toHaveBeenCalledTimes(1);
    const call = vi.mocked(prisma.securityEvent.create).mock.calls[0]?.[0];
    expect(call?.data).toMatchObject({ ...BASE_INPUT, detectionDispatch: { create: {} } });
    expect(call?.include).toEqual({ detectionDispatch: true });
    expect(result.detectionDispatch.id).toBe('dispatch-1');
  });

  it('propagates a failure without any separate write that could orphan a dispatch record (test: transaction rollback leaves no orphan)', async () => {
    vi.mocked(prisma.securityEvent.create).mockRejectedValue(new Error('constraint violation'));

    await expect(securityEventRepository.create(BASE_INPUT)).rejects.toThrow(
      'constraint violation',
    );

    // The single nested-write call is the only thing that was ever
    // attempted — since it rejected, neither row exists; there is no
    // second call this test needs to check was "rolled back," because
    // there never was one.
    expect(prisma.securityEvent.create).toHaveBeenCalledTimes(1);
  });

  it('throws clearly if Prisma ever returns the event without its included dispatch (defensive invariant, not expected in practice)', async () => {
    vi.mocked(prisma.securityEvent.create).mockResolvedValue({
      id: 'evt-1',
      ...BASE_INPUT,
      sourceReportedSeverity: null,
      userId: null,
      userAgent: null,
      metadata: {},
      geoCountry: null,
      geoCity: null,
      createdAt: new Date(),
      detectionDispatch: null,
    } as never);

    await expect(securityEventRepository.create(BASE_INPUT)).rejects.toThrow(
      'nested write invariant violated',
    );
  });
});
