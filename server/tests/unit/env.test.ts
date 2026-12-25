import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../src/config/env';

const validEnv = {
  NODE_ENV: 'test',
  API_PORT: '4000',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  CLIENT_URL: 'http://localhost:5173',
  CORS_ORIGIN: 'http://localhost:5173',
} satisfies NodeJS.ProcessEnv;

describe('parseEnv', () => {
  it('parses a complete, valid environment', () => {
    const env = parseEnv(validEnv);
    expect(env.API_PORT).toBe(4000);
    expect(env.NODE_ENV).toBe('test');
  });

  it('defaults NODE_ENV and API_PORT when omitted', () => {
    const { NODE_ENV: _NODE_ENV, API_PORT: _API_PORT, ...rest } = validEnv;
    const env = parseEnv(rest);
    expect(env.NODE_ENV).toBe('development');
    expect(env.API_PORT).toBe(4000);
  });

  it('keeps existing behavior by default and parses explicit hosted-mode settings', () => {
    const defaults = parseEnv(validEnv);
    expect(defaults.SERVE_CLIENT).toBe(false);
    expect(defaults.PUBLIC_REGISTRATION_ENABLED).toBe(true);
    const hosted = parseEnv({
      ...validEnv,
      SERVE_CLIENT: 'true',
      PUBLIC_REGISTRATION_ENABLED: 'false',
    });
    expect(hosted.SERVE_CLIENT).toBe(true);
    expect(hosted.PUBLIC_REGISTRATION_ENABLED).toBe(false);
    expect(() => parseEnv({ ...validEnv, PUBLIC_REGISTRATION_ENABLED: 'yes' })).toThrow(
      /PUBLIC_REGISTRATION_ENABLED/,
    );
  });

  it('rejects a missing DATABASE_URL', () => {
    const { DATABASE_URL: _DATABASE_URL, ...rest } = validEnv;
    expect(() => parseEnv(rest)).toThrow(/DATABASE_URL/);
  });

  it('rejects a JWT secret shorter than 32 characters', () => {
    expect(() => parseEnv({ ...validEnv, JWT_ACCESS_SECRET: 'too-short' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
  });

  it('rejects an invalid CLIENT_URL', () => {
    expect(() => parseEnv({ ...validEnv, CLIENT_URL: 'not-a-url' })).toThrow(/CLIENT_URL/);
  });

  it('defaults token TTLs, Redis retry behavior, and LOG_LEVEL when omitted', () => {
    const env = parseEnv(validEnv);
    expect(env.ACCESS_TOKEN_TTL_SECONDS).toBe(900);
    expect(env.REFRESH_TOKEN_TTL_SECONDS).toBe(604800);
    expect(env.REDIS_MAX_RETRIES_PER_REQUEST).toBe(2);
    expect(env.REDIS_CONNECT_TIMEOUT_MS).toBe(5000);
    expect(env.LOG_LEVEL).toBeUndefined();
    expect(env.DATABASE_CONNECTION_LIMIT).toBeUndefined();
  });

  it('accepts an explicit LOG_LEVEL and token TTL override', () => {
    const env = parseEnv({ ...validEnv, LOG_LEVEL: 'trace', ACCESS_TOKEN_TTL_SECONDS: '60' });
    expect(env.LOG_LEVEL).toBe('trace');
    expect(env.ACCESS_TOKEN_TTL_SECONDS).toBe(60);
  });

  it('rejects an invalid LOG_LEVEL', () => {
    expect(() => parseEnv({ ...validEnv, LOG_LEVEL: 'verbose' })).toThrow(/LOG_LEVEL/);
  });

  it('rejects a non-numeric ACCESS_TOKEN_TTL_SECONDS', () => {
    expect(() => parseEnv({ ...validEnv, ACCESS_TOKEN_TTL_SECONDS: 'soon' })).toThrow(
      /ACCESS_TOKEN_TTL_SECONDS/,
    );
  });

  it('rejects a missing REDIS_URL', () => {
    const { REDIS_URL: _REDIS_URL, ...rest } = validEnv;
    expect(() => parseEnv(rest)).toThrow(/REDIS_URL/);
  });
});
