/* global document */
import { activity, alerts, severities, selectAlerts, summarize } from './fixtures.js';

const byId = (id) => document.getElementById(id);
function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
}
function metric(title, count, note) {
  const item = element('article', undefined, 'metric');
  item.append(
    element('p', title, 'eyebrow'),
    element('strong', count.toLocaleString('en-US')),
    element('p', note, 'note'),
  );
  return item;
}
function bar(label, count, max, color, tag = 'div') {
  const row = element(tag, undefined, 'bar-row');
  const progress = element('progress', undefined, color);
  progress.max = max;
  progress.value = count;
  progress.setAttribute('aria-label', label + ': ' + count);
  row.append(element('span', label), progress, element('span', String(count)));
  return row;
}

const totals = summarize();
byId('metrics').append(
  metric('Training events', totals.events, 'Fictional telemetry'),
  metric('Sample alerts', totals.alerts, 'Illustrative detections'),
  metric('Open alerts', totals.open, 'Awaiting fictional triage'),
  metric('Sample incidents', totals.incidents, 'Unique case identifiers'),
);
const maxEvents = Math.max(1, ...activity.map((item) => item.events));
byId('activity').append(...activity.map((item) => bar(item.hour, item.events, maxEvents)));
byId('severity-breakdown').append(
  ...severities.map((severity) =>
    bar(severity, totals.severity[severity], totals.alerts, severity.toLowerCase(), 'li'),
  ),
);

const controls = ['search', 'severity', 'status'].map(byId);
const dialog = byId('detail');
let view = 'overview';
byId('close-detail').addEventListener('click', () => dialog.close());

function inspect(record) {
  byId('detail-heading').textContent = record.rule;
  const info = element('dl', undefined, 'details');
  for (const [label, value] of Object.entries({
    'Alert ID': record.id,
    Severity: record.severity,
    'Source IP': record.source + ' (documentation range)',
    Status: record.status,
    Observed: record.time + ' UTC (illustrative)',
    Incident: record.incident || 'Not linked',
    Context: record.description,
  })) {
    info.append(element('dt', label), element('dd', value));
  }
  byId('detail-content').replaceChildren(info);
  dialog.showModal();
}

function render() {
  const selected = selectAlerts(alerts, {
    view,
    query: controls[0].value,
    severity: controls[1].value,
    status: controls[2].value,
  });
  byId('record-count').textContent =
    selected.length + ' of ' + selectAlerts(alerts, { view }).length + ' sample records';
  const rows = selected.map((record) => {
    const row = element('tr');
    const rule = element('td');
    rule.append(
      element('strong', record.rule),
      element('small', record.id + (record.incident ? ' · ' + record.incident : '')),
    );
    const sev = element('td');
    sev.append(element('span', record.severity, 'pill ' + record.severity.toLowerCase()));
    const status = element('td');
    status.append(element('span', record.status, 'state'));
    const inspectCell = element('td');
    const button = element('button', 'Details', 'button subtle');
    button.type = 'button';
    button.setAttribute('aria-label', 'Inspect ' + record.id + ', ' + record.rule);
    button.addEventListener('click', () => inspect(record));
    inspectCell.append(button);
    row.append(
      rule,
      sev,
      element('td', record.source, 'mono'),
      status,
      element('td', record.time, 'mono'),
      inspectCell,
    );
    return row;
  });
  if (!rows.length) {
    const row = element('tr');
    const cell = element('td', 'No sample records match your filters.', 'empty');
    cell.colSpan = 6;
    row.append(cell);
    rows.push(row);
  }
  byId('rows').replaceChildren(...rows);
}

for (const control of controls)
  control.addEventListener(control.tagName === 'INPUT' ? 'input' : 'change', render);
byId('reset').addEventListener('click', () => {
  controls[0].value = '';
  controls[1].value = controls[2].value = 'all';
  render();
});

for (const button of document.querySelectorAll('[data-view]')) {
  button.addEventListener('click', () => {
    view = button.dataset.view;
    for (const nav of document.querySelectorAll('[data-view]')) {
      nav.classList.toggle('active', nav === button);
      nav.setAttribute('aria-pressed', String(nav === button));
    }
    byId('overview').hidden = view !== 'overview';
    byId('operations').hidden = view === 'architecture';
    byId('architecture').hidden = view !== 'architecture';
    byId('table-title').textContent =
      view === 'incidents' ? 'Incident-linked alerts' : 'Alert triage queue';
    render();
  });
}
render();
