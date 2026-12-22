import { DataTable, type DataTableColumn } from '../../components/DataTable';
import type { DashboardTopSources, TopSourceEntry } from '../../types/api';

const numberFormatter = new Intl.NumberFormat();

function MiniBar({ value, max, colorClass }: { value: number; max: number; colorClass: string }) {
  const pct = max > 0 ? Math.max((value / max) * 100, value > 0 ? 4 : 0) : 0;
  return (
    <div className="flex items-center gap-2">
      <span className="w-10 shrink-0 text-right tabular-nums">{numberFormatter.format(value)}</span>
      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-border/50">
        <span className={`block h-full rounded-full ${colorClass}`} style={{ width: `${pct}%` }} />
      </span>
    </div>
  );
}

/** A SOC investigator scans this for "which IP deserves attention next" —
 *  the bars make relative volume legible at a glance instead of forcing a
 *  column-by-column number comparison. */
export function TopSourcesTable({ topSources }: { topSources: DashboardTopSources }) {
  const maxEvents = Math.max(1, ...topSources.sources.map((s) => s.eventCount));
  const maxFailed = Math.max(1, ...topSources.sources.map((s) => s.failedLoginCount));
  const maxAlerts = Math.max(1, ...topSources.sources.map((s) => s.alertCount));

  const columns: DataTableColumn<TopSourceEntry>[] = [
    {
      key: 'sourceIp',
      header: 'Source IP',
      sticky: true,
      render: (row) => <span className="font-mono text-xs">{row.sourceIp}</span>,
    },
    {
      key: 'eventCount',
      header: 'Events',
      className: 'min-w-32',
      render: (row) => <MiniBar value={row.eventCount} max={maxEvents} colorClass="bg-primary" />,
    },
    {
      key: 'failedLoginCount',
      header: 'Failed logins',
      className: 'min-w-32',
      render: (row) => (
        <MiniBar value={row.failedLoginCount} max={maxFailed} colorClass="bg-medium" />
      ),
    },
    {
      key: 'alertCount',
      header: 'Alerts',
      className: 'min-w-32',
      render: (row) => <MiniBar value={row.alertCount} max={maxAlerts} colorClass="bg-critical" />,
    },
  ];

  return (
    <DataTable columns={columns} rows={topSources.sources} getRowKey={(row) => row.sourceIp} />
  );
}
