import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { PageHeader } from '../components/PageHeader';
import { QueryState } from '../components/QueryState';
import { SeverityBadge } from '../components/SeverityBadge';
import { StatusBadge } from '../components/StatusBadge';
import { ArrowRightIcon, ChevronDownIcon } from '../components/icons';
import {
  useAlert,
  useAssignAlert,
  useChangeAlertStatus,
  usePromoteAlert,
} from '../features/alerts/hooks';
import { useAuditLogs } from '../features/audit/hooks';
import { useAuth } from '../lib/auth/useAuth';
import { canManageAlerts, canViewAuditLogs } from '../lib/auth/permissions';
import { legalAlertTransitions } from '../lib/domain/stateMachines';
import { toast } from '../lib/toast/store';
import { formatDateTime, formatMetadata } from '../utils/format';
import type { AlertStatus } from '../types/api';

export function AlertDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();
  const query = useAlert(id);
  const changeStatus = useChangeAlertStatus(id ?? '');
  const assign = useAssignAlert(id ?? '');
  const promote = usePromoteAlert(id ?? '');
  const isAdmin = canViewAuditLogs(user?.role);
  const auditQuery = useAuditLogs(
    { resourceType: 'Alert', resourceId: id, limit: 20 },
    { enabled: isAdmin && !!id },
  );

  const canManage = canManageAlerts(user?.role);

  return (
    <div>
      <PageHeader title="Alert detail" />
      <QueryState
        isLoading={query.isLoading}
        isError={query.isError}
        error={query.error}
        data={query.data}
        onRetry={() => void query.refetch()}
        loadingLabel="Loading alert…"
      >
        {(alert) => {
          const nextStatuses = legalAlertTransitions(alert.status);
          const canPromote = alert.status !== 'RESOLVED' && alert.status !== 'FALSE_POSITIVE';

          function handleStatusChange(next: AlertStatus) {
            changeStatus.mutate(next, {
              onSuccess: () =>
                toast.success(`Alert marked ${next.replace('_', ' ').toLowerCase()}.`),
              onError: () => toast.error('Could not update the alert status.'),
            });
          }

          return (
            <div className="flex flex-col gap-4">
              <Card className="p-6">
                <div className="flex flex-wrap items-center gap-2">
                  <SeverityBadge severity={alert.severity} />
                  <StatusBadge status={alert.status} />
                  <span className="font-mono text-xs text-muted">{alert.ruleId}</span>
                </div>
                <h2 className="mt-3 font-display text-xl font-semibold text-text">{alert.title}</h2>
                <p className="mt-1.5 text-sm text-text-secondary">{alert.description}</p>

                <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-border pt-4 sm:grid-cols-4">
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-muted">Source IP</dt>
                    <dd className="mt-1 font-mono text-sm">{alert.sourceIp ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-muted">Assigned to</dt>
                    <dd className="mt-1 text-sm">{alert.assignedTo?.name ?? 'Unassigned'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-muted">Created</dt>
                    <dd className="mt-1 text-sm">{formatDateTime(alert.createdAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-muted">Resolved</dt>
                    <dd className="mt-1 text-sm">
                      {alert.resolvedAt ? formatDateTime(alert.resolvedAt) : '—'}
                    </dd>
                  </div>
                </dl>

                {canManage && (
                  <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-border pt-4">
                    {/* Only the transitions the backend's own state machine
                        permits from the current status are ever offered —
                        see lib/domain/stateMachines.ts. The backend still
                        re-validates and can 409 if another analyst already
                        moved it. */}
                    {nextStatuses.map((next: AlertStatus) => (
                      <Button
                        key={next}
                        variant="secondary"
                        isLoading={changeStatus.isPending}
                        onClick={() => handleStatusChange(next)}
                      >
                        Mark {next.replace('_', ' ').toLowerCase()}
                      </Button>
                    ))}

                    {alert.assignedTo?.id === user?.id ? (
                      <Button
                        variant="secondary"
                        isLoading={assign.isPending}
                        onClick={() => assign.mutate(null)}
                      >
                        Unassign me
                      </Button>
                    ) : (
                      user && (
                        <Button
                          variant="secondary"
                          isLoading={assign.isPending}
                          onClick={() => assign.mutate(user.id)}
                        >
                          Assign to me
                        </Button>
                      )
                    )}

                    {alert.incident ? (
                      <Link
                        to={`/incidents/${alert.incident.id}`}
                        className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
                      >
                        View linked incident <ArrowRightIcon className="h-3.5 w-3.5" />
                      </Link>
                    ) : (
                      canPromote && (
                        <Button
                          isLoading={promote.isPending}
                          onClick={() =>
                            promote.mutate(undefined, {
                              onSuccess: (result) =>
                                void navigate(`/incidents/${result.incidentId}`),
                              onError: () =>
                                toast.error('Could not promote this alert to an incident.'),
                            })
                          }
                        >
                          Promote to incident
                        </Button>
                      )
                    )}
                  </div>
                )}

                {(changeStatus.isError || assign.isError || promote.isError) && (
                  <p role="alert" className="mt-3 text-sm text-high">
                    {(changeStatus.error ?? assign.error ?? promote.error)?.message ??
                      'The action could not be completed.'}
                  </p>
                )}
              </Card>

              <Card className="p-6">
                <h3 className="mb-3 font-display text-sm font-semibold text-text">
                  Related events
                </h3>
                {alert.events.length === 0 ? (
                  <p className="text-sm text-text-secondary">No linked events.</p>
                ) : (
                  <ul className="flex flex-col divide-y divide-border">
                    {alert.events.map((event) => (
                      <li
                        key={event.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                      >
                        <span className="font-mono text-xs">{event.type}</span>
                        <span className="font-mono text-xs text-muted">{event.sourceIp}</span>
                        <time className="text-xs text-muted">
                          {formatDateTime(event.createdAt)}
                        </time>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              {isAdmin && (
                <Card className="p-6">
                  <h3 className="mb-3 font-display text-sm font-semibold text-text">Audit log</h3>
                  <QueryState
                    isLoading={auditQuery.isLoading}
                    isError={auditQuery.isError}
                    error={auditQuery.error}
                    data={auditQuery.data}
                    loadingLabel="Loading audit history…"
                    isEmpty={(d) => d.logs.length === 0}
                    emptyMessage="No audit entries recorded for this alert yet."
                  >
                    {(result) => (
                      <ul className="flex flex-col divide-y divide-border">
                        {result.logs.map((log) => (
                          <li
                            key={log.id}
                            className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                          >
                            <span className="font-mono text-xs">{log.action}</span>
                            <span className="text-text-secondary">
                              {log.actor ? log.actor.name : 'System'}
                            </span>
                            <time className="text-xs text-muted">
                              {formatDateTime(log.createdAt)}
                            </time>
                          </li>
                        ))}
                      </ul>
                    )}
                  </QueryState>
                </Card>
              )}

              <Card className="p-6">
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-center justify-between font-display text-sm font-semibold text-text">
                    Evidence metadata
                    <ChevronDownIcon className="transition-transform group-open:rotate-180" />
                  </summary>
                  <pre className="scrollbar-thin mt-4 overflow-x-auto rounded-md bg-surface-elevated p-3 font-mono text-xs text-text-secondary">
                    {formatMetadata(alert.metadata)}
                  </pre>
                </details>
              </Card>
            </div>
          );
        }}
      </QueryState>
    </div>
  );
}
