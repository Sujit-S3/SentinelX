import { describe, expect, it } from 'vitest';
import { deterministicHash, isPrivateOrReservedIp } from '../../src/integrations/ipUtils';

describe('deterministicHash', () => {
  it('is deterministic: the same input always produces the same output', () => {
    expect(deterministicHash('203.0.113.7')).toBe(deterministicHash('203.0.113.7'));
  });

  it('different inputs typically produce different outputs', () => {
    expect(deterministicHash('203.0.113.7')).not.toBe(deterministicHash('203.0.113.8'));
  });

  it('always returns a non-negative integer (unsigned 32-bit)', () => {
    const hash = deterministicHash('some-arbitrary-string');
    expect(Number.isInteger(hash)).toBe(true);
    expect(hash).toBeGreaterThanOrEqual(0);
  });
});

describe('isPrivateOrReservedIp', () => {
  it.each([
    '10.0.0.1',
    '10.255.255.255',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '127.0.0.1',
    '169.254.1.1',
    '0.0.0.1',
  ])('treats %s as private/reserved', (ip) => {
    expect(isPrivateOrReservedIp(ip)).toBe(true);
  });

  it.each(['8.8.8.8', '1.1.1.1', '203.0.113.50', '198.51.100.10'])('treats %s as public', (ip) => {
    expect(isPrivateOrReservedIp(ip)).toBe(false);
  });

  it('treats 172.15.255.255 (just below the private range) as public', () => {
    expect(isPrivateOrReservedIp('172.15.255.255')).toBe(false);
  });

  it('treats 172.32.0.0 (just above the private range) as public', () => {
    expect(isPrivateOrReservedIp('172.32.0.0')).toBe(false);
  });

  it('treats IPv6 loopback (::1) as private/reserved', () => {
    expect(isPrivateOrReservedIp('::1')).toBe(true);
  });

  it('treats an IPv6 unique-local address (fc00::/7) as private/reserved', () => {
    expect(isPrivateOrReservedIp('fd12:3456:789a::1')).toBe(true);
  });

  it('treats an IPv6 link-local address (fe80::/10) as private/reserved', () => {
    expect(isPrivateOrReservedIp('fe80::1')).toBe(true);
  });

  it('treats a public IPv6 address as public', () => {
    expect(isPrivateOrReservedIp('2001:db8::1')).toBe(false);
  });
});
