const IPV4_PRIVATE_PATTERNS: RegExp[] = [
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^0\./,
];

/**
 * Deliberately approximate (not a byte-perfect CIDR library) — good enough
 * to keep mock providers from flagging local/private traffic as internet
 * threat intelligence.
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const trimmed = ip.trim().toLowerCase();
  if (trimmed === '::1') return true;

  if (trimmed.includes(':')) {
    const firstGroup = trimmed.split(':')[0] ?? '';
    const value = parseInt(firstGroup, 16);
    if (!Number.isNaN(value)) {
      if (value >= 0xfc00 && value <= 0xfdff) return true; // fc00::/7 (unique local)
      if (value >= 0xfe80 && value <= 0xfebf) return true; // fe80::/10 (link-local)
    }
    return false;
  }

  return IPV4_PRIVATE_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/**
 * FNV-1a, 32-bit. Used to turn an arbitrary IP/domain string into a stable,
 * deterministic pseudo-score for the mock reputation providers — never
 * Math.random(), so results are reproducible across runs and tests.
 */
export function deterministicHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
