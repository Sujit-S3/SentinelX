import { describe, expect, it } from 'vitest';
import { MockIpReputationProvider } from '../../src/integrations/ipReputation.provider';

describe('MockIpReputationProvider', () => {
  const provider = new MockIpReputationProvider();

  it('flags a known malicious test-fixture IP', async () => {
    const result = await provider.check('198.51.100.66');
    expect(result.malicious).toBe(true);
    expect(result.confidence).toBeGreaterThan(0);
  });

  it('never flags a TEST-NET-3 (203.0.113.0/24) address — used throughout this codebase as generic example traffic', async () => {
    const result = await provider.check('203.0.113.7');
    expect(result.malicious).toBe(false);
  });

  it('never flags a private IP as malicious', async () => {
    const result = await provider.check('10.0.0.5');
    expect(result.malicious).toBe(false);
  });

  it('is deterministic: checking the same unknown IP twice gives the same verdict', async () => {
    const first = await provider.check('91.203.44.12');
    const second = await provider.check('91.203.44.12');
    expect(first.malicious).toBe(second.malicious);
    expect(first.confidence).toBe(second.confidence);
  });

  it('always reports its own provider name', async () => {
    const result = await provider.check('8.8.8.8');
    expect(result.provider).toBe('mock-ip-reputation');
  });

  it('confidence is always within 0-100', async () => {
    const ips = ['198.51.100.66', '203.0.113.5', '8.8.8.8', '1.1.1.1', '10.0.0.1'];
    for (const ip of ips) {
      const result = await provider.check(ip);
      expect(result.confidence).toBeGreaterThanOrEqual(0);
      expect(result.confidence).toBeLessThanOrEqual(100);
    }
  });
});
