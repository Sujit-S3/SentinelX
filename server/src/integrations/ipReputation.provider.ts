import { config } from '../config';
import { AbuseIpDbProvider } from './abuseIpDb.provider';
import { deterministicHash, isPrivateOrReservedIp } from './ipUtils';
import type { IIpReputationProvider, NormalizedReputationResult } from './types';

// RFC 5737 documentation ranges. TEST-NET-2 addresses below are explicit,
// named "malicious" fixtures for tests/demos. TEST-NET-3 (203.0.113.0/24)
// is used throughout this codebase's existing tests as generic example
// traffic (e.g. "203.0.113.7") — always treated as benign here so those
// fixtures never collide with the hash-based fallback below.
const KNOWN_MALICIOUS_IPS = new Set(['198.51.100.66', '198.51.100.99']);
const TEST_NET_3_PREFIX = '203.0.113.';

// ~2% of otherwise-unknown IPs are deterministically flagged, so the mock
// isn't "everything is clean" (a detector that can never fire is untested
// in any meaningful way) while staying rare enough not to swamp demos.
const HASH_MALICIOUS_THRESHOLD = 2;

/**
 * Fully deterministic — never Math.random(). The same IP always produces
 * the same verdict, in this process or any other, which is what makes the
 * detector and its tests reproducible without a real network dependency.
 */
export class MockIpReputationProvider implements IIpReputationProvider {
  readonly providerName = 'mock-ip-reputation';

  async check(ip: string): Promise<NormalizedReputationResult> {
    const checkedAt = new Date();

    if (KNOWN_MALICIOUS_IPS.has(ip)) {
      return {
        subject: ip,
        malicious: true,
        confidence: 95,
        categories: ['test-fixture-malicious'],
        provider: this.providerName,
        checkedAt,
      };
    }

    if (ip.startsWith(TEST_NET_3_PREFIX) || isPrivateOrReservedIp(ip)) {
      return {
        subject: ip,
        malicious: false,
        confidence: 5,
        categories: [],
        provider: this.providerName,
        checkedAt,
      };
    }

    const hash = deterministicHash(ip);
    const malicious = hash % 100 < HASH_MALICIOUS_THRESHOLD;
    return {
      subject: ip,
      malicious,
      confidence: malicious ? 70 : 10,
      categories: malicious ? ['heuristic-flagged'] : [],
      provider: this.providerName,
      checkedAt,
    };
  }
}

export const mockIpReputationProvider = new MockIpReputationProvider();

/**
 * The one place that decides mock vs. real: everything downstream (the
 * detector, the detection engine, tests) only ever sees IIpReputationProvider.
 * Real credentials in the environment are the sole switch — no code change,
 * no flag to flip, matching the "plug in later purely via env var" design
 * this interface was built for. See docs/architecture.md's "Threat
 * Intelligence Provider Configuration".
 */
export function getIpReputationProvider(): IIpReputationProvider {
  const { apiKey, timeoutMs } = config.threatIntel.abuseIpDb;
  if (apiKey) {
    return new AbuseIpDbProvider(apiKey, timeoutMs);
  }
  return mockIpReputationProvider;
}
