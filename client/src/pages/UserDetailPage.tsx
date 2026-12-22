import { useParams } from 'react-router-dom';
import { Card } from '../components/Card';
import { PageHeader } from '../components/PageHeader';
import { QueryState } from '../components/QueryState';
import { RoleBadge } from '../components/RoleBadge';
import { UserCircleIcon } from '../components/icons';
import { useUser } from '../features/users/hooks';
import { formatDateTime } from '../utils/format';

export function UserDetailPage() {
  const { id } = useParams<{ id: string }>();
  const query = useUser(id);

  return (
    <div>
      <PageHeader title="User detail" />
      <QueryState
        isLoading={query.isLoading}
        isError={query.isError}
        error={query.error}
        data={query.data}
        onRetry={() => void query.refetch()}
        loadingLabel="Loading user…"
      >
        {(user) => (
          <Card className="p-6">
            <div className="mb-5 flex items-center gap-3 border-b border-border pb-5">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-soft text-primary">
                <UserCircleIcon className="h-6 w-6" />
              </span>
              <div>
                <p className="font-display text-lg font-semibold text-text">{user.name}</p>
                <p className="text-sm text-muted">{user.email}</p>
              </div>
              <RoleBadge role={user.role} className="ml-auto" />
            </div>
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <dt className="text-xs uppercase tracking-wide text-muted">Status</dt>
                <dd className="mt-1 flex items-center gap-1.5 text-sm">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${user.isActive ? 'bg-primary' : 'bg-muted'}`}
                  />
                  {user.isActive ? 'Active' : 'Inactive'}
                </dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-muted">Created</dt>
                <dd className="mt-1 text-sm">{formatDateTime(user.createdAt)}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-muted">Last login</dt>
                <dd className="mt-1 text-sm">
                  {user.lastLoginAt ? formatDateTime(user.lastLoginAt) : 'Never'}
                </dd>
              </div>
            </dl>
          </Card>
        )}
      </QueryState>
    </div>
  );
}
