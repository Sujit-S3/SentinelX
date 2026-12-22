import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/reputationCache.repository');

import { IpReputationDetector } from '../../src/detection/detectors/ipReputation.detector';
import type {
  IIpReputationProvider,
  NormalizedReputationResult,
} from '../../src/integrations/types';
import { reputationCacheRepository } from '../../src/repositories/reputationCache.repository';
import type { SafeSecurityEvent } from '../../src/services/securityEvent.service';

function makeEvent(overrides: Partial<SafeSecurityEvent> = {}): SafeSecurityEvent {
  return {
    id: 'evt-1',
    type: 'LOGIN_FAILURE',
    severity: 'LOW',
    sourceReportedSeverity: null,
    sourceIp: '198.51.100.66',
    userId: null,
    metadata: {},
    userAgent: null,
    geoCountry: null,
    geoCity: null,
    createdAt: new Date(),
    ...overrides,
  };
}

function fakeProvider(result: NormalizedReputationResult | Error): IIpReputationProvider {
  return {
    providerName: 'fake-ip-rep',
    check: async () => {
      if (result instanceof Error) throw result;
      return result;
    },
  };
}

function makeResult(
  overrides: Partial<NormalizedReputationResult> = {},
): NormalizedReputationResult {
  return {
    subject: '198.51.100.66',
    malicious: true,
    confidence: 95,
    categories: ['test'],
    provider: 'fake-ip-rep',
    checkedAt: new Date(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(reputationCacheRepository.findFresh).mockResolvedValue(null);
});

describe('IpReputationDetector', () => {
  it('fires when the provider reports the IP as malicious', async () => {
    const detector = new IpReputationDetector(fakeProvider(makeResult({ malicious: true })));
    const outcome = await detector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('finding');
    if (outcome.status === 'finding') {
      expect(outcome.finding.dedupeDimensions).toEqual(['ip', '198.51.100.66']);
    }
  });

  it('returns no_finding when the provider reports the IP as benign', async () => {
    const detector = new IpReputationDetector(fakeProvider(makeResult({ malicious: false })));
    const outcome = await detector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('no_finding');
  });

  it('returns provider_unavailable when the provider throws, never treating it as malicious', async () => {
    const detector = new IpReputationDetector(fakeProvider(new Error('provider down')));
    const outcome = await detector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('provider_unavailable');
  });

  it('uses a cached result instead of calling the provider when a fresh cache entry exists', async () => {
    vi.mocked(reputationCacheRepository.findFresh).mockResolvedValue({
      id: 'cache-1',
      subject: '198.51.100.66',
      subjectType: 'IP',
      score: 95,
      category: 'malicious',
      provider: 'cached-provider',
      raw: { malicious: true, confidence: 95, categories: ['cached'] },
      checkedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    let providerCalled = false;
    const provider: IIpReputationProvider = {
      providerName: 'should-not-be-called',
      check: async () => {
        providerCalled = true;
        return makeResult();
      },
    };
    const detector = new IpReputationDetector(provider);
    const outcome = await detector.evaluate({ event: makeEvent() });
    expect(providerCalled).toBe(false);
    expect(outcome.status).toBe('finding');
  });

  it('includes provider confidence and categories in evidence', async () => {
    const detector = new IpReputationDetector(
      fakeProvider(makeResult({ confidence: 77, categories: ['botnet'] })),
    );
    const outcome = await detector.evaluate({ event: makeEvent() });
    if (outcome.status === 'finding') {
      expect(outcome.finding.evidence.confidence).toBe(77);
      expect(outcome.finding.evidence.categories).toEqual(['botnet']);
    }
  });
});
