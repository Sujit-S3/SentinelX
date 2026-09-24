import { config } from '../config';
import { deterministicHash } from './ipUtils';
import type { IDomainReputationProvider, NormalizedReputationResult } from './types';
import { VirusTotalDomainProvider } from './virusTotalDomain.provider';

const KNOWN_MALICIOUS_DOMAINS = new Set(['evil-test.example', 'malicious-test.example']);
const KNOWN_BENIGN_DOMAINS = new Set(['safe-test.example']);
const HASH_MALICIOUS_THRESHOLD = 2; // ~2% of otherwise-unknown domains

/**
 * Defensive normalization only. This mock never makes a network request
 * (no SSRF surface today), but a future real provider swap should receive
 * a bare hostname rather than an arbitrary URL — normalizing now keeps
 * that swap a config change, not a code change.
 */
function normalizeDomain(input: string): string {
  let value = input.trim().toLowerCase();
  if (value.includes('://')) {
    try {
      value = new URL(value).hostname;
    } catch {
      // Not a parseable URL — fall through with the trimmed/lowercased
      // raw value; the detector treats an empty/malformed result as
      // not_applicable rather than throwing.
    }
  }
  return value.replace(/\/.*$/, '');
}

/** Fully deterministic — never Math.random(). See ipReputation.provider.ts. */
export class MockDomainReputationProvider implements IDomainReputationProvider {
  readonly providerName = 'mock-domain-reputation';

  async check(domain: string): Promise<NormalizedReputationResult> {
    const subject = normalizeDomain(domain);
    const checkedAt = new Date();

    if (KNOWN_MALICIOUS_DOMAINS.has(subject)) {
      return {
        subject,
        malicious: true,
        confidence: 90,
        categories: ['test-fixture-malicious'],
        provider: this.providerName,
        checkedAt,
      };
    }

    if (KNOWN_BENIGN_DOMAINS.has(subject)) {
      return {
        subject,
        malicious: false,
        confidence: 5,
        categories: [],
        provider: this.providerName,
        checkedAt,
      };
    }

    const hash = deterministicHash(subject);
    const malicious = hash % 100 < HASH_MALICIOUS_THRESHOLD;
    return {
      subject,
      malicious,
      confidence: malicious ? 70 : 10,
      categories: malicious ? ['heuristic-flagged'] : [],
      provider: this.providerName,
      checkedAt,
    };
  }
}

export const mockDomainReputationProvider = new MockDomainReputationProvider();

/**
 * The one place that decides mock vs. real: everything downstream (the
 * detector, the detection engine, tests) only ever sees IDomainReputationProvider.
 * Real credentials in the environment are the sole switch — no code change,
 * no flag to flip, matching the "plug in later purely via env var" design
 * this interface was built for. See docs/architecture.md's "Threat
 * Intelligence Provider Configuration".
 */
export function getDomainReputationProvider(): IDomainReputationProvider {
  const { apiKey, timeoutMs } = config.threatIntel.virusTotal;
  if (apiKey) {
    return new VirusTotalDomainProvider(apiKey, timeoutMs);
  }
  return mockDomainReputationProvider;
}
