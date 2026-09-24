import { describe, expect, it } from 'vitest';
import { DetectorRegistry } from '../../src/detection/registry';
import type { DetectionOutcome, IDetectionRule } from '../../src/detection/types';

function makeDetector(overrides: Partial<IDetectionRule> = {}): IDetectionRule {
  return {
    ruleId: 'FAKE_RULE',
    name: 'Fake detector',
    interestedEventTypes: ['LOGIN_FAILURE'],
    enabled: true,
    evaluate: async (): Promise<DetectionOutcome> => ({ status: 'no_finding' }),
    ...overrides,
  };
}

describe('DetectorRegistry', () => {
  it('returns detectors interested in a given event type', () => {
    const registry = new DetectorRegistry();
    const detector = makeDetector({ interestedEventTypes: ['LOGIN_FAILURE'] });
    registry.register(detector);
    expect(registry.getDetectorsFor('LOGIN_FAILURE')).toEqual([detector]);
  });

  it('excludes detectors not interested in the event type', () => {
    const registry = new DetectorRegistry();
    registry.register(makeDetector({ interestedEventTypes: ['LOGIN_SUCCESS'] }));
    expect(registry.getDetectorsFor('LOGIN_FAILURE')).toEqual([]);
  });

  it('excludes disabled detectors even if interested in the event type', () => {
    const registry = new DetectorRegistry();
    registry.register(makeDetector({ interestedEventTypes: ['LOGIN_FAILURE'], enabled: false }));
    expect(registry.getDetectorsFor('LOGIN_FAILURE')).toEqual([]);
  });

  it('returns multiple detectors interested in the same event type, in registration order', () => {
    const registry = new DetectorRegistry();
    const a = makeDetector({ ruleId: 'A', interestedEventTypes: ['LOGIN_SUCCESS'] });
    const b = makeDetector({ ruleId: 'B', interestedEventTypes: ['LOGIN_SUCCESS'] });
    registry.register(a);
    registry.register(b);
    expect(registry.getDetectorsFor('LOGIN_SUCCESS')).toEqual([a, b]);
  });

  it('getAll returns every registered detector regardless of type/enabled state', () => {
    const registry = new DetectorRegistry();
    const a = makeDetector({ ruleId: 'A', enabled: false });
    registry.register(a);
    expect(registry.getAll()).toEqual([a]);
  });
});
