/* global process */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath, URL } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';

const random = () => randomBytes(32).toString('hex');
const password = random();
const env = {
  NODE_ENV: 'production',
  SERVE_CLIENT: 'true',
  PUBLIC_REGISTRATION_ENABLED: 'false',
  DATABASE_URL:
    'postgresql://fixture:' +
    password +
    '@example.invalid/sentinelx_pilot?sslmode=require&sslaccept=strict&sslcert=' +
    encodeURIComponent(fileURLToPath(new URL(import.meta.url))),
  REDIS_URL: 'rediss://default:' + random() + '@example.invalid:6380',
  JWT_ACCESS_SECRET: random(),
  JWT_REFRESH_SECRET: random(),
  CLIENT_URL: 'https://pilot.example.invalid',
  CORS_ORIGIN: 'https://pilot.example.invalid',
};
function run(overrides = {}) {
  return spawnSync(
    process.execPath,
    [fileURLToPath(new URL('./check-pilot-env.mjs', import.meta.url))],
    { env: { ...env, ...overrides }, encoding: 'utf8' },
  );
}
test('accepts only correctly configured private hosted startup', () => {
  const result = run();
  assert.equal(result.status, 0);
  assert.doesNotMatch(result.stdout + result.stderr, new RegExp(password));
});
test('blocks unsafe origins, reused JWTs, disabled TLS and public registration before DB access', () => {
  for (const overrides of [
    { PUBLIC_REGISTRATION_ENABLED: 'true' },
    { DATABASE_URL: env.DATABASE_URL.replace('/sentinelx_pilot', '/existing_database') },
    {
      DATABASE_URL: env.DATABASE_URL.replace('sslaccept=strict', 'sslaccept=accept_invalid_certs'),
    },
    { REDIS_URL: env.REDIS_URL.replace('rediss:', 'redis:') },
    { CLIENT_URL: 'http://pilot.example.invalid' },
    { CORS_ORIGIN: 'https://another.example.invalid' },
    { JWT_REFRESH_SECRET: env.JWT_ACCESS_SECRET },
    { PILOT_ADMIN_PASSWORD: random() },
    { PILOT_BOOTSTRAP_CONFIRM: 'yes' },
    { PILOT_BOOTSTRAP_CONFIRM: 'CREATE_EMPTY_SYNTHETIC_PILOT' },
    { DATABASE_URL: 'not-a-url-' + password },
  ]) {
    const result = run(overrides);
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.stdout + result.stderr, new RegExp(password));
  }
});
