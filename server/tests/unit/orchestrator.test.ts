import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/services/securityEvent.service');
vi.mock('../../src/services/alert.service');

import { DetectorRegistry } from '../../src/detection/registry';
import type { DetectionFinding, DetectionOutcome, IDetectionRule } from '../../src/detection/types';
import { runDetectionForEvent } from '../../src/detection/orchestrator';
import { createAlertFromFinding } from '../../src/services/alert.service';
import { getEventById } from '../../src/services/securityEvent.service';
import type { SafeSecurityEvent } from '../../src/services/securityEvent.service';

function makeEvent(overrides: Partial<SafeSecurityEvent> = {}): SafeSecurityEvent {
  return {
    id: 'evt-1',
    type: 'LOGIN_FAILURE',
    severity: 'LOW',
    sourceReportedSeverity: null,
    sourceIp: '203.0.113.7',
    userId: null,
    metadata: {},
    userAgent: null,
    geoCountry: null,
    geoCity: null,
    createdAt: new Date(),
    ...overrides,
  };
}

function makeDetector(
  ruleId: string,
  evaluate: () => Promise<DetectionOutcome>,
  interestedEventTypes: IDetectionRule['interestedEventTypes'] = ['LOGIN_FAILURE'],
): IDetectionRule {
  return { ruleId, name: ruleId, interestedEventTypes, enabled: true, evaluate };
}

function makeFinding(overrides: Partial<DetectionFinding> = {}): DetectionFinding {
  return {
    ruleId: 'A',
    reason: 'test',
    evidence: {},
    triggeringEventIds: ['evt-1'],
    subject: {},
    dedupeDimensions: ['test'],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('runDetectionForEvent', () => {
  it("runs every detector registered for the event's type", async () => {
    vi.mocked(getEventById).mockResolvedValue(makeEvent());
    const registry = new DetectorRegistry();
    let aCalled = false;
    let bCalled = false;
    registry.register(
      makeDetector('A', async () => {
        aCalled = true;
        return { status: 'no_finding' };
      }),
    );
    registry.register(
      makeDetector('B', async () => {
        bCalled = true;
        return { status: 'no_finding' };
      }),
    );

    await runDetectionForEvent('evt-1', registry);

    expect(aCalled).toBe(true);
    expect(bCalled).toBe(true);
  });

  it('does not run a detector uninterested in the event type', async () => {
    vi.mocked(getEventById).mockResolvedValue(makeEvent({ type: 'LOGIN_FAILURE' }));
    const registry = new DetectorRegistry();
    let called = false;
    registry.register(
      makeDetector(
        'OTHER',
        async () => {
          called = true;
          return { status: 'no_finding' };
        },
        ['LOGIN_SUCCESS'],
      ),
    );

    await runDetectionForEvent('evt-1', registry);
    expect(called).toBe(false);
  });

  it('one detector throwing does not prevent the others from running', async () => {
    vi.mocked(getEventById).mockResolvedValue(makeEvent());
    const registry = new DetectorRegistry();
    let secondCalled = false;
    registry.register(
      makeDetector('FAILS', async () => {
        throw new Error('boom');
      }),
    );
    registry.register(
      makeDetector('SUCCEEDS', async () => {
        secondCalled = true;
        return { status: 'no_finding' };
      }),
    );

    await expect(runDetectionForEvent('evt-1', registry)).resolves.toBeUndefined();
    expect(secondCalled).toBe(true);
  });

  it('creates an alert when a detector returns a finding', async () => {
    vi.mocked(getEventById).mockResolvedValue(makeEvent());
    const registry = new DetectorRegistry();
    const finding = makeFinding();
    registry.register(makeDetector('A', async () => ({ status: 'finding', finding })));

    await runDetectionForEvent('evt-1', registry);
    expect(createAlertFromFinding).toHaveBeenCalledWith(finding);
  });

  it.each(['no_finding', 'insufficient_data', 'not_applicable', 'provider_unavailable'] as const)(
    'does not create an alert for a %s outcome',
    async (status) => {
      vi.mocked(getEventById).mockResolvedValue(makeEvent());
      const registry = new DetectorRegistry();
      const outcome: DetectionOutcome =
        status === 'no_finding' ? { status } : { status, reason: 'n/a' };
      registry.register(makeDetector('A', async () => outcome));

      await runDetectionForEvent('evt-1', registry);
      expect(createAlertFromFinding).not.toHaveBeenCalled();
    },
  );
});
