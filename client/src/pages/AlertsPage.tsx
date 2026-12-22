import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { SelectField } from '../components/form';
import { Pagination } from '../components/Pagination';
import { PageHeader } from '../components/PageHeader';
import { QueryState } from '../components/QueryState';
import { TableSkeleton } from '../components/Skeleton';
import { SeverityBadge } from '../components/SeverityBadge';
import { StatusBadge } from '../components/StatusBadge';
import { useAlerts } from '../features/alerts/hooks';
import { formatDateTime } from '../utils/format';
import type { Alert, AlertSeverity, AlertStatus } from '../types/api';

const STATUSES: AlertStatus[] = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'FALSE_POSITIVE'];
const SEVERITIES: AlertSeverity[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

const columns: DataTableColumn<Alert>[] = [
  {
    key: 'title',
    header: 'Alert',
    sticky: true,
    className: 'min-w-56',
    render: (row) => (
      <div className="flex flex-col gap-1.5">
        <SeverityBadge severity={row.severity} className="w-fit" />
        <span className="font-medium text-text">{row.title}</span>
      </div>
    ),
  },
  { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} /> },
  {
    key: 'assignedTo',
    header: 'Assigned to',
    render: (row) => row.assignedTo?.name ?? <span className="text-muted">Unassigned</span>,
  },
  {
    key: 'createdAt',
    header: 'Created',
    render: (row) => <span className="text-text-secondary">{formatDateTime(row.createdAt)}</span>,
  },
];

export function AlertsPage() {
  const navigate = useNavigate();
  const [status, setStatus] = useState<AlertStatus | ''>('');
  const [severity, setSeverity] = useState<AlertSeverity | ''>('');
  const [page, setPage] = useState(1);
  const hasFilters = !!(status || severity);

  const query = useAlerts({
    status: status || undefined,
    severity: severity || undefined,
    page,
    limit: 50,
  });

  function resetFilters() {
    setStatus('');
    setSeverity('');
    setPage(1);
  }

  return (
    <div>
      <PageHeader
        title="Alerts"
        description="Detected security conditions requiring analyst triage."
      />

      <Card className="mb-4 flex flex-wrap items-end gap-3 p-4">
        <div role="group" aria-label="Status filter" className="flex flex-wrap gap-1.5">
          <button
            type="button"
            aria-pressed={status === ''}
            onClick={() => {
              setStatus('');
              setPage(1);
            }}
            className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
              status === ''
                ? 'border-primary/40 bg-primary-soft text-primary'
                : 'border-border-strong text-text-secondary hover:text-text'
            }`}
          >
            All
          </button>
          {STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={status === s}
              onClick={() => {
                setStatus(s);
                setPage(1);
              }}
              className={`rounded-md border px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                status === s
                  ? 'border-primary/40 bg-primary-soft text-primary'
                  : 'border-border-strong text-text-secondary hover:text-text'
              }`}
            >
              {s.replace('_', ' ').toLowerCase()}
            </button>
          ))}
        </div>
        <SelectField
          label="Severity"
          value={severity}
          onChange={(e) => {
            setSeverity(e.target.value as AlertSeverity | '');
            setPage(1);
          }}
          className="w-full sm:w-44"
        >
          <option value="">All severities</option>
          {SEVERITIES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </SelectField>
        {hasFilters && (
          <Button variant="ghost" onClick={resetFilters}>
            Reset
          </Button>
        )}
      </Card>

      <Card>
        <QueryState
          isLoading={query.isLoading}
          isError={query.isError}
          error={query.error}
          data={query.data}
          onRetry={() => void query.refetch()}
          skeleton={<TableSkeleton columns={4} />}
          isEmpty={(d) => d.alerts.length === 0}
          emptyMessage={
            hasFilters ? 'Nothing matched the selected filters.' : 'No alerts detected — all clear.'
          }
        >
          {(result) => (
            <>
              <DataTable
                columns={columns}
                rows={result.alerts}
                getRowKey={(row) => row.id}
                onRowActivate={(row) => void navigate(`/alerts/${row.id}`)}
              />
              <Pagination pagination={result.pagination} onPageChange={setPage} />
            </>
          )}
        </QueryState>
      </Card>
    </div>
  );
}
