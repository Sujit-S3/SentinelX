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
import { PlusIcon } from '../components/icons';
import { useIncidents } from '../features/incidents/hooks';
import { CreateIncidentDialog } from '../features/incidents/CreateIncidentDialog';
import { useAuth } from '../lib/auth/useAuth';
import { canManageIncidents } from '../lib/auth/permissions';
import { formatDateTime } from '../utils/format';
import type { Incident, IncidentStatus } from '../types/api';

const STATUSES: IncidentStatus[] = ['OPEN', 'INVESTIGATING', 'CONTAINED', 'RESOLVED', 'CLOSED'];

const columns: DataTableColumn<Incident>[] = [
  {
    key: 'title',
    header: 'Incident',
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
  { key: 'createdBy', header: 'Created by', render: (row) => row.createdBy.name },
  {
    key: 'createdAt',
    header: 'Created',
    render: (row) => <span className="text-text-secondary">{formatDateTime(row.createdAt)}</span>,
  },
];

export function IncidentsPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [status, setStatus] = useState<IncidentStatus | ''>('');
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);

  const query = useIncidents({ status: status || undefined, page, limit: 50 });

  return (
    <div>
      <PageHeader
        title="Incidents"
        description="Grouped investigations spanning one or more alerts."
        actions={
          canManageIncidents(user?.role) && (
            <Button onClick={() => setCreateOpen(true)}>
              <PlusIcon className="h-4 w-4" />
              New incident
            </Button>
          )
        }
      />

      <Card className="mb-4 flex flex-wrap items-end gap-3 p-4">
        <SelectField
          label="Status"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as IncidentStatus | '');
            setPage(1);
          }}
          className="w-full sm:w-52"
        >
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </SelectField>
        {status && (
          <Button variant="ghost" onClick={() => setStatus('')}>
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
          skeleton={<TableSkeleton columns={5} />}
          isEmpty={(d) => d.incidents.length === 0}
          emptyMessage={
            status ? 'Nothing matched the selected filters.' : 'No active incidents — all clear.'
          }
        >
          {(result) => (
            <>
              <DataTable
                columns={columns}
                rows={result.incidents}
                getRowKey={(row) => row.id}
                onRowActivate={(row) => void navigate(`/incidents/${row.id}`)}
              />
              <Pagination pagination={result.pagination} onPageChange={setPage} />
            </>
          )}
        </QueryState>
      </Card>

      {createOpen && (
        <CreateIncidentDialog
          onClose={() => setCreateOpen(false)}
          onCreated={(incident) => void navigate(`/incidents/${incident.id}`)}
        />
      )}
    </div>
  );
}
