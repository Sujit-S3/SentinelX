import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card } from '../components/Card';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { Pagination } from '../components/Pagination';
import { PageHeader } from '../components/PageHeader';
import { QueryState } from '../components/QueryState';
import { RoleBadge } from '../components/RoleBadge';
import { TableSkeleton } from '../components/Skeleton';
import { useUsers } from '../features/users/hooks';
import { formatDateTime } from '../utils/format';
import type { User } from '../types/api';

const columns: DataTableColumn<User>[] = [
  {
    key: 'name',
    header: 'Name',
    sticky: true,
    render: (row) => (
      <div className="flex flex-col">
        <span className="font-medium text-text">{row.name}</span>
        <span className="text-xs text-muted">{row.email}</span>
      </div>
    ),
  },
  { key: 'role', header: 'Role', render: (row) => <RoleBadge role={row.role} /> },
  {
    key: 'isActive',
    header: 'Status',
    render: (row) => (
      <span
        className={`inline-flex items-center gap-1.5 text-sm ${row.isActive ? 'text-primary' : 'text-muted'}`}
      >
        <span className={`h-1.5 w-1.5 rounded-full ${row.isActive ? 'bg-primary' : 'bg-muted'}`} />
        {row.isActive ? 'Active' : 'Inactive'}
      </span>
    ),
  },
  {
    key: 'createdAt',
    header: 'Created',
    render: (row) => <span className="text-text-secondary">{formatDateTime(row.createdAt)}</span>,
  },
];

export function UsersPage() {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const query = useUsers({ page, limit: 20 });

  return (
    <div>
      <PageHeader title="Users" description="Account directory. ADMIN only." />
      <Card>
        <QueryState
          isLoading={query.isLoading}
          isError={query.isError}
          error={query.error}
          data={query.data}
          onRetry={() => void query.refetch()}
          skeleton={<TableSkeleton columns={4} />}
          isEmpty={(d) => d.users.length === 0}
          emptyMessage="No users found."
        >
          {(result) => (
            <>
              <DataTable
                columns={columns}
                rows={result.users}
                getRowKey={(row) => row.id}
                onRowActivate={(row) => void navigate(`/users/${row.id}`)}
              />
              <Pagination pagination={result.pagination} onPageChange={setPage} />
            </>
          )}
        </QueryState>
      </Card>
    </div>
  );
}
