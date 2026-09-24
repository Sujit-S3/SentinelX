import { describe, expect, it } from 'vitest';
import {
  buildRefreshCookieOptions,
  REFRESH_COOKIE_PATH,
} from '../../src/utils/refreshCookie';

describe('buildRefreshCookieOptions', () => {
  it('is always httpOnly, sameSite=strict, and scoped to the whole auth path (not just /refresh, so logout can read and revoke it too)', () => {
    for (const isProduction of [true, false]) {
      const opts = buildRefreshCookieOptions(isProduction, 60_000);
      expect(opts.httpOnly).toBe(true);
      expect(opts.sameSite).toBe('strict');
      expect(opts.path).toBe(REFRESH_COOKIE_PATH);
      expect(opts.path).toBe('/api/auth');
    }
  });

  it('sets secure only in production (a real browser drops Secure cookies over plain HTTP)', () => {
    expect(buildRefreshCookieOptions(true, 60_000).secure).toBe(true);
    expect(buildRefreshCookieOptions(false, 60_000).secure).toBe(false);
  });

  it('passes through the computed maxAge', () => {
    expect(buildRefreshCookieOptions(true, 12345).maxAge).toBe(12345);
  });
});
