/* global process, console */
import { existsSync } from 'node:fs';
import { URL } from 'node:url';

const roles = ['ADMIN', 'ANALYST', 'VIEWER'];
function check(condition, description) {
  if (!condition) throw new Error(description);
}
// No raw values, connection strings, passwords, certificate contents or driver
// diagnostics ever printed. Fail before applying migrations or serving traffic.
try {
  const e = process.env;
  check(e.NODE_ENV === 'production', 'NODE_ENV=production');
  check(
    e.SERVE_CLIENT === 'true' && e.PUBLIC_REGISTRATION_ENABLED === 'false',
    'same-origin client and private registration settings',
  );
  const url = new URL(e.DATABASE_URL ?? '');
  check(
    ['postgresql:', 'postgres:'].includes(url.protocol) &&
      url.pathname === '/sentinelx_pilot' &&
      url.hostname &&
      url.username &&
      url.password,
    'dedicated sentinelx_pilot PostgreSQL database',
  );
  check(
    url.searchParams.get('sslmode') === 'require' && url.searchParams.get('sslaccept') === 'strict',
    'verified PostgreSQL TLS',
  );
  const certificate = url.searchParams.get('sslcert');
  check(certificate && existsSync(certificate), 'mounted PostgreSQL CA certificate');
  const redis = new URL(e.REDIS_URL ?? '');
  check(
    redis.protocol === 'rediss:' && redis.hostname && redis.password,
    'authenticated TLS Redis/Valkey URI',
  );
  check(
    (e.JWT_ACCESS_SECRET?.length ?? 0) >= 32 &&
      (e.JWT_REFRESH_SECRET?.length ?? 0) >= 32 &&
      e.JWT_ACCESS_SECRET !== e.JWT_REFRESH_SECRET,
    'two independent JWT secrets',
  );
  const origin = new URL(e.CLIENT_URL ?? '');
  check(
    origin.protocol === 'https:' &&
      origin.origin === e.CLIENT_URL &&
      e.CLIENT_URL === e.CORS_ORIGIN,
    'same exact HTTPS CLIENT_URL and CORS_ORIGIN',
  );
  if (e.PILOT_BOOTSTRAP_CONFIRM) {
    check(
      e.PILOT_BOOTSTRAP_CONFIRM === 'CREATE_EMPTY_SYNTHETIC_PILOT',
      'explicit pilot bootstrap confirmation',
    );
    for (const role of roles) {
      check(
        e['PILOT_' + role + '_EMAIL'] && (e['PILOT_' + role + '_PASSWORD']?.length ?? 0) >= 24,
        'private bootstrap account configuration for ' + role,
      );
    }
  } else {
    for (const role of roles) {
      check(
        !e['PILOT_' + role + '_EMAIL'] && !e['PILOT_' + role + '_PASSWORD'],
        'remove all one-time bootstrap settings together',
      );
    }
  }
  console.log('Hosted pilot configuration checks passed.');
} catch (error) {
  // Only print our fixed diagnostic labels. URL constructor errors can contain
  // a password-bearing URL as metadata; never print their details.
  console.error(
    error instanceof TypeError
      ? 'Hosted pilot configuration invalid. Check private URI settings.'
      : 'Hosted pilot configuration refused: ' + error.message,
  );
  process.exitCode = 1;
}
