/* global process, console, fetch, AbortSignal */
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import { PrismaClient } from '@prisma/client';

const root = fileURLToPath(new URL('../', import.meta.url));
const containers = [];
const children = [];
const random = () => randomBytes(32).toString('hex');
const id = randomUUID().slice(0, 8);
const dbPassword = random();
const redisPassword = random();
const rolePasswords = { ADMIN: random(), ANALYST: random(), VIEWER: random() };
const roleEmail = (role) => role.toLowerCase() + '@sentinelx.local';

function command(bin, args, options = {}) {
  try {
    return execFileSync(bin, args, {
      cwd: root,
      encoding: 'utf8',
      timeout: 180000,
      stdio: ['ignore', 'pipe', 'pipe'],
      ...options,
    }).trim();
  } catch {
    throw new Error(bin + ' command failed (private output suppressed)');
  }
}
function docker(args, options) {
  return command('docker', args, options);
}
function launch(bin, args, env, cwd = root) {
  const child = spawn(bin, args, { cwd, env, stdio: 'ignore' });
  children.push(child);
  child.on('error', () => {
    /* readiness will fail, without printing credentials */
  });
  return child;
}
function runContainer(args, options) {
  const container = docker(['run', '--rm', '-d', ...args], options);
  assert.match(container, /^[a-f0-9]{12,64}$/);
  containers.push(container);
  return container;
}
function portOf(container, port) {
  const value = docker(['port', container, port + '/tcp']);
  assert.match(value, /^127\.0\.0\.1:\d+$/);
  return Number(value.split(':').at(-1));
}
async function until(check, label, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const result = await check();
      if (result) return result;
    } catch {
      /* wait */
    }
    await sleep(250);
  }
  throw new Error(label + ' did not become ready');
}
async function getPort() {
  const server = createServer();
  await new Promise((yes, no) => {
    server.once('error', no);
    server.listen(0, '127.0.0.1', yes);
  });
  const address = server.address();
  const port = address.port;
  await new Promise((yes, no) => server.close((err) => (err ? no(err) : yes())));
  return port;
}
let db;
async function main() {
  // Intentionally limited to a fresh GitHub-hosted isolated runner. No existing
  // Docker resources, .env, user databases, or credentials are inspected.
  assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Run only in the isolated CI job');
  assert.ok(existsSync(resolve(root, 'client/dist/index.html')), 'Build same-origin client first');
  const pg = runContainer(
    [
      '--name',
      'sx-pg-' + id,
      '-p',
      '127.0.0.1::5432',
      '-e',
      'POSTGRES_USER=sx_acceptance',
      '-e',
      'POSTGRES_DB=sx_acceptance',
      '-e',
      'POSTGRES_PASSWORD',
      'postgres:16-alpine',
    ],
    { env: { ...process.env, POSTGRES_PASSWORD: dbPassword } },
  );
  const redis = runContainer([
    '--name',
    'sx-redis-' + id,
    '-p',
    '127.0.0.1::6379',
    'redis:7-alpine',
    'redis-server',
    '--requirepass',
    redisPassword,
    '--maxmemory-policy',
    'noeviction',
    '--save',
    '',
    '--appendonly',
    'no',
  ]);
  const pgPort = portOf(pg, 5432),
    redisPort = portOf(redis, 6379),
    apiPort = await getPort();
  await until(
    () =>
      docker(['exec', pg, 'pg_isready', '-h', '127.0.0.1', '-U', 'sx_acceptance', '-d', 'sx_acceptance']).includes(
        'accepting connections',
      ),
    'PostgreSQL',
  );
  await until(
    () =>
      docker(['exec', '-e', 'REDISCLI_AUTH', redis, 'redis-cli', 'PING'], {
        env: { ...process.env, REDISCLI_AUTH: redisPassword },
      }) === 'PONG',
    'Redis',
  );
  console.log('PASS: isolated Postgres 16 and authenticated Redis 7');
  const base = 'http://localhost:' + apiPort;
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: 'test',
    API_PORT: String(apiPort),
    SERVE_CLIENT: 'true',
    PUBLIC_REGISTRATION_ENABLED: 'false',
    DATABASE_URL:
      'postgresql://sx_acceptance:' + dbPassword + '@127.0.0.1:' + pgPort + '/sx_acceptance',
    REDIS_URL: 'redis://:' + redisPassword + '@127.0.0.1:' + redisPort,
    JWT_ACCESS_SECRET: random(),
    JWT_REFRESH_SECRET: random(),
    CLIENT_URL: base,
    CORS_ORIGIN: base,
    DATABASE_CONNECTION_LIMIT: '4',
    LOG_LEVEL: 'error',
    DOTENV_CONFIG_PATH: resolve(root, '.acceptance-nonexistent-' + id),
    SEED_ADMIN_PASSWORD: rolePasswords.ADMIN,
    SEED_ANALYST_PASSWORD: rolePasswords.ANALYST,
    SEED_VIEWER_PASSWORD: rolePasswords.VIEWER,
  };
  command('npm', ['run', 'prisma:migrate:deploy', '-w', 'server'], { env });
  command('node', ['--import', 'tsx', 'prisma/seed.ts'], { env, cwd: resolve(root, 'server') });
  db = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
  // Historical, fictional baseline counts in six complete prior hours. No
  // public API lets clients forge a timestamp. Insert historical rows only
  // in our isolated fixture DB; the present-day triggering events go over API.
  const hour = Math.floor(Date.now() / 3600000) * 3600000;
  const baseline = [];
  for (let h = 1; h <= 8; h += 1) {
    for (let i = 0; i < (h % 2 ? 1 : 2); i += 1) {
      baseline.push({
        type: 'API_ABUSE',
        sourceIp: '203.0.113.77',
        metadata: { synthetic: true },
        createdAt: new Date(hour - h * 3600000 + 60000 + i),
      });
    }
  }
  await db.securityEvent.createMany({ data: baseline });
  launch('node', ['dist/server.js'], { ...env, NODE_ENV: 'production' }, resolve(root, 'server'));
  await until(
    async () => (await fetch(base + '/health/ready', { signal: AbortSignal.timeout(2000) })).ok,
    'actual API',
  );
  const home = await fetch(base);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type'), /text\/html/);
  assert.match(home.headers.get('x-robots-tag'), /noindex/);
  for (const m of (await home.text()).matchAll(/(?:src|href)="(\/assets\/[^" ]+)"/g)) {
    assert.equal((await fetch(base + m[1])).status, 200);
  }
  const missing = await fetch(base + '/api/not-a-real-route');
  assert.equal(missing.status, 404);
  assert.match(missing.headers.get('content-type'), /application\/json/);
  console.log('PASS: same-origin actual client HTML/assets, API health and API JSON 404');

  async function api(path, token, method = 'GET', body) {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(10000),
    });
    return { status: res.status, data: await res.json(), cookie: res.headers.get('set-cookie') };
  }
  assert.equal((await api('/api/alerts')).status, 401);
  assert.equal(
    (
      await api('/api/auth/register', null, 'POST', {
        email: 'new@example.invalid',
        password: random(),
        name: 'Synthetic',
      })
    ).status,
    403,
  );
  const roles = {};
  for (const role of Object.keys(rolePasswords)) {
    const res = await api('/api/auth/login', null, 'POST', {
      email: roleEmail(role),
      password: rolePasswords[role],
    });
    assert.equal(res.status, 200, role + ' login');
    assert.equal(res.data.data.user.role, role);
    assert.match(res.cookie, /HttpOnly/i);
    assert.match(res.cookie, /Secure/i);
    assert.match(res.cookie, /SameSite=Strict/i);
    roles[role] = { token: res.data.data.accessToken, id: res.data.data.user.id };
  }
  const admin = roles.ADMIN.token,
    analyst = roles.ANALYST.token,
    viewer = roles.VIEWER.token;
  assert.equal((await api('/api/users', admin)).status, 200);
  assert.equal((await api('/api/users', analyst)).status, 403);
  assert.equal((await api('/api/users', viewer)).status, 403);
  console.log(
    'PASS: Admin/Analyst/Viewer real login, secure session cookies, disabled registration, admin-only users',
  );
  const seeded = await until(async () => {
    const r = await api('/api/alerts?limit=100', admin);
    return (
      r.status === 200 &&
      r.data.data.find((a) => a.ruleId === 'BRUTE_FORCE_LOGIN' && a.status === 'OPEN')
    );
  }, 'seeded brute-force detection');
  assert.equal((await api('/api/alerts/' + seeded.id, viewer)).status, 200);
  assert.equal(
    (await api('/api/alerts/' + seeded.id + '/status', viewer, 'PATCH', { status: 'ACKNOWLEDGED' }))
      .status,
    403,
  );

  async function event(body) {
    const res = await api('/api/events', analyst, 'POST', {
      ...body,
      metadata: { synthetic: true, ...body.metadata },
    });
    assert.equal(res.status, 201, 'authorized synthetic ' + body.type + ' ingest');
    return res.data.data.event.id;
  }
  const actor = roles.ANALYST.id;
  for (let i = 0; i < 4; i += 1)
    await event({ type: 'LOGIN_FAILURE', sourceIp: '203.0.113.21', userId: actor });
  await event({ type: 'LOGIN_SUCCESS', sourceIp: '198.51.100.10', userId: actor });
  await sleep(1100);
  await event({ type: 'LOGIN_SUCCESS', sourceIp: '198.51.100.20', userId: actor });
  await event({ type: 'SUSPICIOUS_IP', sourceIp: '198.51.100.66' });
  await event({
    type: 'SUSPICIOUS_DOMAIN',
    sourceIp: '203.0.113.70',
    metadata: { domain: 'evil-test.example' },
  });
  for (let i = 0; i < 6; i += 1) await event({ type: 'API_ABUSE', sourceIp: '203.0.113.77' });
  const expected = [
    'BRUTE_FORCE_LOGIN',
    'SUSPICIOUS_LOGIN',
    'IMPOSSIBLE_TRAVEL',
    'IP_REPUTATION',
    'DOMAIN_REPUTATION',
    'ANOMALOUS_ACTIVITY',
  ];
  const all = await until(
    async () => {
      const r = await api('/api/alerts?limit=100', admin);
      if (r.status !== 200) return false;
      const found = new Set(r.data.data.map((a) => a.ruleId));
      return expected.every((rule) => found.has(rule)) ? r.data.data : false;
    },
    'all six real detector pipeline rules',
    90000,
  );
  console.log(
    'PASS: six actual detection rules with synthetic fixtures (mock reputation and geo providers, no real provider calls)',
  );
  const another = all.find((a) => a.ruleId === 'DOMAIN_REPUTATION' && a.status === 'OPEN');
  assert.ok(another);
  assert.equal(
    (
      await api('/api/alerts/' + another.id + '/status', analyst, 'PATCH', {
        status: 'ACKNOWLEDGED',
      })
    ).status,
    200,
  );
  console.log('PASS: Analyst triage enabled, Viewer mutation blocked by API');

  // W3C WebDriver against the installed Chrome/ChromeDriver on ubuntu-24.04.
  // This is real UI verification (not jsdom, not simulated network).
  const driverPath = process.env.CHROMEWEBDRIVER
    ? resolve(process.env.CHROMEWEBDRIVER, 'chromedriver')
    : 'chromedriver';
  const driverPort = await getPort();
  launch(driverPath, ['--port=' + driverPort], process.env);
  const wdBase = 'http://127.0.0.1:' + driverPort;
  await until(async () => (await fetch(wdBase + '/status')).ok, 'ChromeDriver');
  async function wd(path, method = 'GET', body) {
    const res = await fetch(wdBase + path, {
      method,
      ...(body
        ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : {}),
      signal: AbortSignal.timeout(30000),
    });
    const data = await res.json();
    if (!res.ok || data.value?.error)
      throw new Error(
        'WebDriver ' + method + ' ' + path.replace(/\/session\/[^/]+/, '/session/[id]') + ' failed',
      );
    return data.value;
  }
  async function browserRole(role, work) {
    const session = await wd('/session', 'POST', {
      capabilities: {
        alwaysMatch: {
          browserName: 'chrome',
          pageLoadStrategy: 'eager',
          'goog:chromeOptions': {
            args: ['--headless=new', '--disable-dev-shm-usage', '--window-size=1440,900'],
          },
        },
      },
    });
    const prefix = '/session/' + session.sessionId;
    const exec = (script, args = []) => wd(prefix + '/execute/sync', 'POST', { script, args });
    const goto = (url) => wd(prefix + '/url', 'POST', { url });
    const element = async (using, value) =>
      (await wd(prefix + '/element', 'POST', { using, value }))[
        'element-6066-11e4-a52e-4f735466cecf'
      ];
    const fill = async (selector, text) =>
      wd(prefix + '/element/' + (await element('css selector', selector)) + '/value', 'POST', {
        text,
      });
    const click = async (using, value) =>
      wd(prefix + '/element/' + (await element(using, value)) + '/click', 'POST', {});
    try {
      await goto(base + '/login');
      await until(
        () => exec("return !!document.querySelector('input[type=email]')"),
        role + ' login form',
      );
      await fill('input[type=email]', roleEmail(role));
      await fill('input[type=password]', rolePasswords[role]);
      await click('css selector', 'button[type=submit]');
      await until(
        () => exec("return location.pathname === '/dashboard'"),
        role + ' actual UI login',
      );
      await goto(base + '/alerts/' + seeded.id);
      await until(
        () => exec("return document.body.innerText.includes('BRUTE_FORCE_LOGIN')"),
        role + ' actual alert view',
      );
      await work({ exec, click, goto });
    } finally {
      await wd(prefix, 'DELETE').catch(() => {});
    }
  }
  await browserRole('ADMIN', async ({ exec, click }) => {
    await click('xpath', "//button[normalize-space()='Mark acknowledged']");
    await until(
      () =>
        exec(
          "return [...document.querySelectorAll('button')].some(b=>b.textContent.trim() === 'Mark resolved')",
        ),
      'Admin acknowledge UI',
    );
    await click('xpath', "//button[normalize-space()='Mark resolved']");
    await until(
      () =>
        exec(
          "return [...document.querySelectorAll('button')].every(b=>b.textContent.trim() !== 'Mark resolved')",
        ),
      'Admin resolve UI',
    );
  });
  await browserRole('ANALYST', async ({ exec, goto }) => {
    await goto(base + '/alerts/' + another.id);
    await until(
      () => exec("return document.body.innerText.includes('DOMAIN_REPUTATION')"),
      'Analyst actual alert view',
    );
    assert.equal(
      await exec(
        "return [...document.querySelectorAll('button')].some(b=>b.textContent.trim() === 'Mark resolved')",
      ),
      true,
    );
  });
  await browserRole('VIEWER', async ({ exec }) => {
    assert.equal(
      await exec(
        "return [...document.querySelectorAll('button')].some(b=>/^Mark |^Assign to me$|^Promote/.test(b.textContent.trim()))",
      ),
      false,
    );
    assert.equal(await exec("return document.body.innerText.includes('Resolved')"), true);
  });
  assert.equal((await api('/api/alerts/' + seeded.id, viewer)).data.data.alert.status, 'RESOLVED');
  const logs = await api('/api/audit-logs?resourceId=' + seeded.id, admin);
  assert.equal(logs.status, 200);
  assert.ok(logs.data.data.filter((log) => log.action === 'alert.status.changed').length >= 2);
  assert.equal((await db.alert.findUnique({ where: { id: seeded.id } })).status, 'RESOLVED');
  console.log(
    'PASS: actual Chromium UI Admin acknowledge + resolve, Analyst controls, Viewer read-only; DB and audit persistence',
  );
}
try {
  await main();
} finally {
  if (db) await db.$disconnect().catch(() => {});
  for (const child of children.reverse()) child.kill('SIGTERM');
  await sleep(1000);
  for (const container of containers.reverse()) {
    try {
      docker(['rm', '-f', container]);
    } catch {
      /* --rm may already have removed it */
    }
  }
}
