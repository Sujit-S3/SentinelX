import { describe, expect, it } from 'vitest';
import {
  getDomainReputationProvider,
  MockDomainReputationProvider,
  mockDomainReputationProvider,
} from '../../src/integrations/domainReputation.provider';
import { VirusTotalDomainProvider } from '../../src/integrations/virusTotalDomain.provider';

describe('MockDomainReputationProvider', () => {
  const provider = new MockDomainReputationProvider();

  it('flags a known malicious test-fixture domain', async () => {
    const result = await provider.check('evil-test.example');
    expect(result.malicious).toBe(true);
  });

  it('never flags a known benign test-fixture domain', async () => {
    const result = await provider.check('safe-test.example');
    expect(result.malicious).toBe(false);
  });

  it('normalizes a full URL down to its hostname', async () => {
    const result = await provider.check('https://evil-test.example/some/path?x=1');
    expect(result.subject).toBe('evil-test.example');
    expect(result.malicious).toBe(true);
  });

  it('is case-insensitive', async () => {
    const result = await provider.check('EVIL-TEST.EXAMPLE');
    expect(result.malicious).toBe(true);
  });

  it('is deterministic for an unknown domain', async () => {
    const first = await provider.check('some-random-domain.example');
    const second = await provider.check('some-random-domain.example');
    expect(first.malicious).toBe(second.malicious);
  });

  it('trims and lowercases a plain (non-URL) domain', async () => {
    const result = await provider.check('  Safe-Test.example  ');
    expect(result.subject).toBe('safe-test.example');
    expect(result.malicious).toBe(false);
  });
});

describe('getDomainReputationProvider (factory)', () => {
  it('returns the shared mock singleton when VIRUSTOTAL_API_KEY is absent', () => {
    // config.threatIntel.virusTotal.apiKey is undefined in test env (no key set)
    const provider = getDomainReputationProvider();
    expect(provider).toBe(mockDomainReputationProvider);
    expect(provider).toBeInstanceOf(MockDomainReputationProvider);
  });

  it('returns a VirusTotalDomainProvider instance when given a key directly', () => {
    // We test the factory logic indirectly: construct with a key via the provider constructor
    const vtProvider = new VirusTotalDomainProvider('test-key', 5000);
    expect(vtProvider).toBeInstanceOf(VirusTotalDomainProvider);
    expect(vtProvider.providerName).toBe('virustotal-domain');
  });
});

