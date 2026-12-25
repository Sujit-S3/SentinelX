import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { activity, alerts, selectAlerts, summarize } from '../public/fixtures.js';

test('all source addresses use reserved documentation ranges and records are immutable', () => {
  assert.equal(new Set(alerts.map((record) => record.id)).size, alerts.length);
  for (const record of alerts) {
    assert.match(record.source, /^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d{1,3}$/);
    assert.ok(Object.isFrozen(record));
  }
  assert.ok(Object.isFrozen(alerts));
  assert.ok(Object.isFrozen(activity));
});

test('summary is calculated from fixtures and never live telemetry', () => {
  const totals = summarize();
  assert.deepEqual(totals, {
    events: 1560,
    alerts: 10,
    open: 3,
    incidents: 3,
    severity: { Critical: 2, High: 3, Medium: 3, Low: 2 },
  });
  assert.equal(summarize([], []).events, 0);
});

test('search, severity, status and incident filters compose without mutating original data', () => {
  assert.equal(selectAlerts(alerts, { query: '  DEMO-010 ' }).length, 1);
  assert.deepEqual(
    selectAlerts(alerts, { view: 'incidents', severity: 'High', status: 'Open' }).map((r) => r.id),
    ['DEMO-008'],
  );
  assert.equal(selectAlerts(alerts, { query: 'NO-MATCH' }).length, 0);
  assert.equal(selectAlerts(alerts, { view: 'incidents' }).length, 6);
  assert.equal(alerts.length, 10);
});

test('deployment only serves static public files and blocks connections and form submissions', () => {
  const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.equal(config.outputDirectory, 'public');
  assert.equal(config.buildCommand, '');
  assert.equal(config.installCommand, '');
  const csp = config.headers[0].headers.find(
    (item) => item.key === 'Content-Security-Policy',
  ).value;
  assert.match(csp, /connect-src 'none'/);
  assert.match(csp, /form-action 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const { window } = new JSDOM(html);
  const { document } = window;
  assert.match(
    document.body.textContent.replace(/\s+/g, ' '),
    /All activity, addresses and incidents below are fictional training data/,
  );
  assert.equal(
    document.querySelector('link[rel=canonical]').href,
    'https://sentinelx-demo-one.vercel.app/',
  );
  const robots = readFileSync(new URL('../public/robots.txt', import.meta.url), 'utf8');
  const sitemap = readFileSync(new URL('../public/sitemap.xml', import.meta.url), 'utf8');
  assert.ok(robots.includes('Sitemap: https://sentinelx-demo-one.vercel.app/sitemap.xml'));
  assert.ok(sitemap.includes('<loc>https://sentinelx-demo-one.vercel.app/</loc>'));
  window.close();
  assert.doesNotMatch(html, /<form\b|type="password"/);
  assert.match(html, /href="https:\/\/github\.com\/Sujit-S3\/SentinelX"/);
});

test('DOM interactions render fixtures, search, filter, inspect, reset and navigate without network calls', async () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const { window } = new JSDOM(html, { url: 'https://sentinel-demo.invalid/' });
  const { document } = window;
  globalThis.document = document;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error('Static demo must not fetch');
  };
  try {
    const dialog = document.querySelector('dialog');
    // jsdom does not implement showModal/close. Native browser dialog is used in production.
    dialog.showModal = () => dialog.setAttribute('open', '');
    dialog.close = () => dialog.removeAttribute('open');
    await import('../public/app.js');
    assert.equal(document.querySelectorAll('#metrics article').length, 4);
    assert.equal(document.querySelectorAll('#activity progress').length, 6);
    assert.equal(document.querySelectorAll('#rows tr').length, 10);
    assert.equal(document.querySelector('#record-count').textContent, '10 of 10 sample records');
    const search = document.querySelector('#search');
    search.value = 'DEMO-010';
    search.dispatchEvent(new window.Event('input'));
    assert.equal(document.querySelectorAll('#rows tr').length, 1);
    document.querySelector('#rows button').click();
    assert.equal(dialog.open, true);
    assert.match(document.querySelector('#detail-content').textContent, /DEMO-010/);
    assert.match(document.querySelector('#detail-content').textContent, /documentation range/);
    document.querySelector('#close-detail').click();
    assert.equal(dialog.open, false);
    document.querySelector('#reset').click();
    assert.equal(document.querySelectorAll('#rows tr').length, 10);
    document.querySelector('[data-view="incidents"]').click();
    assert.equal(document.querySelectorAll('#rows tr').length, 6);
    assert.equal(document.querySelector('#overview').hidden, true);
    const severity = document.querySelector('#severity');
    severity.value = 'Critical';
    severity.dispatchEvent(new window.Event('change'));
    assert.equal(document.querySelectorAll('#rows tr').length, 2);
    search.value = 'no-match';
    search.dispatchEvent(new window.Event('input'));
    assert.match(document.querySelector('#rows').textContent, /No sample records match/);
    document.querySelector('[data-view="architecture"]').click();
    assert.equal(document.querySelector('#operations').hidden, true);
    assert.equal(document.querySelector('#architecture').hidden, false);
    document.querySelector('#reset').click();
    document.querySelector('[data-view="overview"]').click();
    assert.equal(document.querySelector('#overview').hidden, false);
    assert.equal(document.querySelectorAll('#rows tr').length, 10);
  } finally {
    delete globalThis.document;
    globalThis.fetch = originalFetch;
    window.close();
  }
});
