import { useState } from 'react';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { TextField } from '../components/form';
import { Pagination } from '../components/Pagination';
import { PageHeader } from '../components/PageHeader';
import { QueryState } from '../components/QueryState';
import { TableSkeleton } from '../components/Skeleton';
import { useAuditLogs } from '../features/audit/hooks';
import { formatDateTime } from '../utils/format';
import type { AuditLog } from '../types/api';

const columns: DataTableColumn<AuditLog>[] = [
  {
    key: 'actor',
    header: 'Actor',
    sticky: true,
    render: (row) =>
      row.actor ? (
        <div className="flex flex-col">
          <span className="font-medium text-text">{row.actor.name}</span>
          <span className="text-xs text-muted">{row.actor.role}</span>
        </div>
      ) : (
        <span className="text-muted">System / deleted user</span>
      ),
  },
  {
    key: 'action',
    header: 'Action',
    render: (row) => <span className="font-mono text-xs">{row.action}</span>,
  },
  {
    key: 'resource',
    header: 'Resource',
    render: (row) => (
      <span className="font-mono text-xs text-text-secondary">
        {row.resourceType}
        {row.resourceId ? `#${row.resourceId.slice(0, 8)}` : ''}
      </span>
    ),
  },
  {
    key: 'createdAt',
    header: 'Time',
    render: (row) => <span className="text-text-secondary">{formatDateTime(row.createdAt)}</span>,
  },
];

export function AuditLogsPage() {
  const [action, setAction] = useState('');
  const [resourceType, setResourceType] = useState('');
  const [actorId, setActorId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [page, setPage] = useState(1);
  const hasFilters = !!(action || resourceType || actorId || startDate || endDate);

  const query = useAuditLogs({
    action: action || undefined,
    resourceType: resourceType || undefined,
    actorId: actorId || undefined,
    startDate: startDate ? new Date(startDate).toISOString() : undefined,
    endDate: endDate ? new Date(endDate).toISOString() : undefined,
    page,
    limit: 50,
  });

  function resetFilters() {
    setAction('');
    setResourceType('');
    setActorId('');
    setStartDate('');
    setEndDate('');
    setPage(1);
  }

  return (
    <div>
      <PageHeader
        title="Audit Logs"
        description="Append-only record of every security-sensitive action. ADMIN only."
      />

      <Card className="mb-4 flex flex-wrap items-end gap-3 p-4">
        <TextField
          label="Action"
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            setPage(1);
          }}
          placeholder="alert.status.changed"
          className="w-full font-mono sm:w-52"
        />
        <TextField
          label="Resource type"
          value={resourceType}
          onChange={(e) => {
            setResourceType(e.target.value);
            setPage(1);
          }}
          placeholder="Alert"
          className="w-full sm:w-36"
        />
        <TextField
          label="Actor ID"
          value={actorId}
          onChange={(e) => {
            setActorId(e.target.value);
            setPage(1);
          }}
          placeholder="UUID"
          className="w-full font-mono sm:w-44"
        />
        <TextField
          label="From"
          type="datetime-local"
          value={startDate}
          onChange={(e) => {
            setStartDate(e.target.value);
            setPage(1);
          }}
          className="w-full sm:w-48"
        />
        <TextField
          label="To"
          type="datetime-local"
          value={endDate}
          onChange={(e) => {
            setEndDate(e.target.value);
            setPage(1);
          }}
          className="w-full sm:w-48"
        />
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
          isEmpty={(d) => d.logs.length === 0}
          emptyMessage={
            hasFilters
              ? 'Nothing matched the selected filters.'
              : 'No audit log entries recorded yet.'
          }
        >
          {(result) => (
            <>
              <DataTable columns={columns} rows={result.logs} getRowKey={(row) => row.id} />
              <Pagination pagination={result.pagination} onPageChange={setPage} />
            </>
          )}
        </QueryState>
      </Card>
    </div>
  );
}
