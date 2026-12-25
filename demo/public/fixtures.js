// All records are invented for this static portfolio. IP addresses are RFC 5737 documentation ranges.
export const activity = Object.freeze(
  [
    { hour: '00–04', events: 163 },
    { hour: '04–08', events: 124 },
    { hour: '08–12', events: 372 },
    { hour: '12–16', events: 285 },
    { hour: '16–20', events: 420 },
    { hour: '20–24', events: 196 },
  ].map(Object.freeze),
);

export const severities = Object.freeze(['Critical', 'High', 'Medium', 'Low']);
export const alerts = Object.freeze(
  [
    {
      id: 'DEMO-010',
      rule: 'Brute force threshold',
      severity: 'Critical',
      source: '192.0.2.18',
      status: 'Open',
      time: '20:42',
      incident: 'INC-DEMO-003',
      description:
        'Illustrates how a burst of failed sign-ins can create an alert requiring analyst review.',
    },
    {
      id: 'DEMO-009',
      rule: 'Impossible travel',
      severity: 'High',
      source: '198.51.100.24',
      status: 'Acknowledged',
      time: '19:17',
      incident: 'INC-DEMO-002',
      description:
        'Illustrates an implausible location change between two fictional successful sign-ins.',
    },
    {
      id: 'DEMO-008',
      rule: 'Suspicious login',
      severity: 'High',
      source: '203.0.113.61',
      status: 'Open',
      time: '18:54',
      incident: 'INC-DEMO-003',
      description: 'An unfamiliar sample sign-in context is presented for investigation.',
    },
    {
      id: 'DEMO-007',
      rule: 'Domain reputation',
      severity: 'Medium',
      source: '192.0.2.52',
      status: 'Open',
      time: '17:13',
      incident: null,
      description:
        'Shows a fictional domain-reputation finding, with no real domain or external lookup.',
    },
    {
      id: 'DEMO-006',
      rule: 'Anomaly baseline',
      severity: 'Medium',
      source: '198.51.100.93',
      status: 'Acknowledged',
      time: '16:36',
      incident: null,
      description: 'An illustrative activity-volume anomaly compared with a fictional baseline.',
    },
    {
      id: 'DEMO-005',
      rule: 'IP reputation',
      severity: 'High',
      source: '203.0.113.19',
      status: 'Resolved',
      time: '15:10',
      incident: 'INC-DEMO-001',
      description:
        'Tests the appearance of a resolved incident tied to a fabricated reputation finding.',
    },
    {
      id: 'DEMO-004',
      rule: 'Suspicious login',
      severity: 'Low',
      source: '192.0.2.75',
      status: 'False positive',
      time: '13:05',
      incident: null,
      description: 'Represents a sample analyst conclusion that the activity was benign.',
    },
    {
      id: 'DEMO-003',
      rule: 'Anomaly baseline',
      severity: 'Medium',
      source: '203.0.113.80',
      status: 'Resolved',
      time: '11:48',
      incident: 'INC-DEMO-001',
      description: 'A training alert marked resolved after fictional review.',
    },
    {
      id: 'DEMO-002',
      rule: 'Brute force threshold',
      severity: 'Critical',
      source: '198.51.100.12',
      status: 'Acknowledged',
      time: '09:21',
      incident: 'INC-DEMO-002',
      description: 'A sample critical alert related to fictional repeated sign-in failures.',
    },
    {
      id: 'DEMO-001',
      rule: 'IP reputation',
      severity: 'Low',
      source: '192.0.2.3',
      status: 'Resolved',
      time: '08:29',
      incident: null,
      description: 'A low-severity example retained for reference in this static training dataset.',
    },
  ].map(Object.freeze),
);

export function selectAlerts(
  records,
  { view = 'overview', query = '', severity = 'all', status = 'all' } = {},
) {
  const needle = query.trim().toLowerCase();
  return records.filter(
    (item) =>
      (view !== 'incidents' || Boolean(item.incident)) &&
      (severity === 'all' || item.severity === severity) &&
      (status === 'all' || item.status === status) &&
      (!needle ||
        [item.id, item.rule, item.source, item.incident, item.description]
          .filter(Boolean)
          .some((value) => value.toLowerCase().includes(needle))),
  );
}

export function summarize(records = alerts, buckets = activity) {
  return {
    events: buckets.reduce((sum, item) => sum + item.events, 0),
    alerts: records.length,
    open: records.filter((item) => item.status === 'Open').length,
    incidents: new Set(records.map((item) => item.incident).filter(Boolean)).size,
    severity: Object.fromEntries(
      severities.map((severity) => [
        severity,
        records.filter((item) => item.severity === severity).length,
      ]),
    ),
  };
}
