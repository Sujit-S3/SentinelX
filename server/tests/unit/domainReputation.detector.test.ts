import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/reputationCache.repository');

import { DomainReputationDetector } from '../../src/detection/detectors/domainReputation.detector';
import type {
  IDomainReputationProvider,
  NormalizedReputationResult,
} from '../../src/integrations/types';
import { reputationCacheRepository } from '../../src/repositories/reputationCache.repository';
import type { SafeSecurityEvent } from '../../src/services/securityEvent.service';

function makeEvent(overrides: Partial<SafeSecurityEvent> = {}): SafeSecurityEvent {
  return {
    id: 'evt-1',
    type: 'SUSPICIOUS_DOMAIN',
    severity: 'LOW',
    sourceReportedSeverity: null,
    sourceIp: '203.0.113.7',
    userId: null,
    metadata: { domain: 'evil-test.example' },
    userAgent: null,
    geoCountry: null,
    geoCity: null,
    createdAt: new Date(),
    ...overrides,
  };
}

function fakeProvider(result: NormalizedReputationResult | Error): IDomainReputationProvider {
  return {
    providerName: 'fake-domain-rep',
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
    subject: 'evil-test.example',
    malicious: true,
    confidence: 90,
    categories: ['test'],
    provider: 'fake-domain-rep',
    checkedAt: new Date(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(reputationCacheRepository.findFresh).mockResolvedValue(null);
});

describe('DomainReputationDetector', () => {
  it('returns not_applicable when metadata has no domain field', async () => {
    const detector = new DomainReputationDetector(fakeProvider(makeResult()));
    const outcome = await detector.evaluate({ event: makeEvent({ metadata: {} }) });
    expect(outcome.status).toBe('not_applicable');
  });

  it('returns not_applicable when metadata is not an object', async () => {
    const detector = new DomainReputationDetector(fakeProvider(makeResult()));
    const outcome = await detector.evaluate({
      event: makeEvent({ metadata: 'not-an-object' as never }),
    });
    expect(outcome.status).toBe('not_applicable');
  });

  it('fires when the domain is reported malicious', async () => {
    const detector = new DomainReputationDetector(fakeProvider(makeResult({ malicious: true })));
    const outcome = await detector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('finding');
    if (outcome.status === 'finding') {
      expect(outcome.finding.dedupeDimensions).toEqual(['domain', 'evil-test.example']);
    }
  });

  it('returns no_finding when the domain is benign', async () => {
    const detector = new DomainReputationDetector(fakeProvider(makeResult({ malicious: false })));
    const outcome = await detector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('no_finding');
  });

  it('returns provider_unavailable when the provider throws', async () => {
    const detector = new DomainReputationDetector(fakeProvider(new Error('down')));
    const outcome = await detector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('provider_unavailable');
  });
});
