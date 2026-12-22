import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { PageHeader } from '../components/PageHeader';
import { QueryState } from '../components/QueryState';
import { SeverityBadge } from '../components/SeverityBadge';
import { StatusBadge } from '../components/StatusBadge';
import { Tabs, type TabDef } from '../components/Tabs';
import { TextField } from '../components/form';
import {
  useAddIncidentNote,
  useAssignIncident,
  useChangeIncidentStatus,
  useIncident,
} from '../features/incidents/hooks';
import { useAuditLogs } from '../features/audit/hooks';
import { useAuth } from '../lib/auth/useAuth';
import {
  canManageIncidents,
  canPerformIncidentTransition,
  canViewAuditLogs,
} from '../lib/auth/permissions';
import { legalIncidentTransitions } from '../lib/domain/stateMachines';
import { toast } from '../lib/toast/store';
import { formatDateTime, formatRelativeTime } from '../utils/format';
import type { IncidentDetail, IncidentStatus } from '../types/api';

function OverviewTab({ incident }: { incident: IncidentDetail }) {
  const { user } = useAuth();
  const changeStatus = useChangeIncidentStatus(incident.id);
  const assign = useAssignIncident(incident.id);
  const canManage = canManageIncidents(user?.role);
  const nextStatuses = legalIncidentTransitions(incident.status).filter((next) =>
    canPerformIncidentTransition(user?.role, incident.status, next),
  );

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-secondary">{incident.description}</p>
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div>
          <dt className="text-xs uppercase tracking-wide text-muted">Created by</dt>
          <dd className="mt-1 text-sm">{incident.createdBy.name}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wide text-muted">Assigned to</dt>
          <dd className="mt-1 text-sm">{incident.assignedTo?.name ?? 'Unassigned'}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wide text-muted">Created</dt>
          <dd className="mt-1 text-sm">{formatDateTime(incident.createdAt)}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wide text-muted">Resolved</dt>
          <dd className="mt-1 text-sm">
            {incident.resolvedAt ? formatDateTime(incident.resolvedAt) : '—'}
          </dd>
        </div>
      </dl>

      {canManage && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
          {nextStatuses.map((next: IncidentStatus) => (
            <Button
              key={next}
              variant="secondary"
              isLoading={changeStatus.isPending}
              onClick={() =>
                changeStatus.mutate(next, {
                  onSuccess: () => toast.success(`Incident moved to ${next.toLowerCase()}.`),
                  onError: () => toast.error('Could not update the incident status.'),
                })
              }
            >
              Move to {next.toLowerCase()}
            </Button>
          ))}

          {incident.assignedTo?.id === user?.id ? (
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
        </div>
      )}

      {(changeStatus.isError || assign.isError) && (
        <p role="alert" className="text-sm text-high">
          {(changeStatus.error ?? assign.error)?.message ?? 'The action could not be completed.'}
        </p>
      )}
    </div>
  );
}

function RelatedAlertsTab({ incident }: { incident: IncidentDetail }) {
  if (incident.alerts.length === 0) {
    return <p className="text-sm text-text-secondary">No alerts linked to this incident.</p>;
  }
  return (
    <ul className="flex flex-col divide-y divide-border">
      {incident.alerts.map((alert) => (
        <li key={alert.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <Link to={`/alerts/${alert.id}`} className="font-medium text-primary hover:underline">
            {alert.title}
          </Link>
          <div className="flex items-center gap-2">
            <SeverityBadge severity={alert.severity} />
            <StatusBadge status={alert.status} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function NotesTab({ incident }: { incident: IncidentDetail }) {
  const { user } = useAuth();
  const addNote = useAddIncidentNote(incident.id);
  const [noteContent, setNoteContent] = useState('');
  const canManage = canManageIncidents(user?.role);

  function handleAddNote(event: FormEvent) {
    event.preventDefault();
    const content = noteContent.trim();
    if (!content) return;
    addNote.mutate(content, {
      onSuccess: () => {
        setNoteContent('');
        toast.success('Note added.');
      },
    });
  }

  return (
    <div>
      <p className="mb-3 text-xs text-muted">
        Append-only — notes cannot be edited or deleted once added.
      </p>
      <ol className="flex flex-col gap-3">
        {incident.notes.map((note) => (
          <li key={note.id} className="rounded-lg border border-border p-3.5">
            <p className="text-sm text-text">{note.content}</p>
            <p className="mt-2 text-xs text-muted">
              {note.author.name} &middot;{' '}
              <time dateTime={note.createdAt}>{formatRelativeTime(note.createdAt)}</time>
            </p>
          </li>
        ))}
        {incident.notes.length === 0 && (
          <p className="text-sm text-text-secondary">No investigation notes yet.</p>
        )}
      </ol>

      {canManage && (
        <form
          onSubmit={handleAddNote}
          className="mt-4 flex flex-col gap-2 border-t border-border pt-4"
        >
          <TextField
            label="Add a note"
            value={noteContent}
            onChange={(e) => setNoteContent(e.target.value)}
            maxLength={10_000}
          />
          <Button
            type="submit"
            variant="secondary"
            isLoading={addNote.isPending}
            className="self-end"
          >
            Add note
          </Button>
        </form>
      )}
    </div>
  );
}

function AuditLogTab({ incidentId }: { incidentId: string }) {
  const query = useAuditLogs({ resourceType: 'Incident', resourceId: incidentId, limit: 20 });
  return (
    <QueryState
      isLoading={query.isLoading}
      isError={query.isError}
      error={query.error}
      data={query.data}
      loadingLabel="Loading audit history…"
      isEmpty={(d) => d.logs.length === 0}
      emptyMessage="No audit entries recorded for this incident yet."
    >
      {(result) => (
        <ul className="flex flex-col divide-y divide-border">
          {result.logs.map((log) => (
            <li
              key={log.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
            >
              <span className="font-mono text-xs">{log.action}</span>
              <span className="text-text-secondary">{log.actor ? log.actor.name : 'System'}</span>
              <time className="text-xs text-muted">{formatDateTime(log.createdAt)}</time>
            </li>
          ))}
        </ul>
      )}
    </QueryState>
  );
}

export function IncidentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const query = useIncident(id);
  const isAdmin = canViewAuditLogs(user?.role);

  return (
    <div>
      <PageHeader title="Incident detail" />
      <QueryState
        isLoading={query.isLoading}
        isError={query.isError}
        error={query.error}
        data={query.data}
        onRetry={() => void query.refetch()}
        loadingLabel="Loading incident…"
      >
        {(incident) => {
          const tabs: TabDef[] = [
            { id: 'overview', label: 'Overview', content: <OverviewTab incident={incident} /> },
            {
              id: 'alerts',
              label: 'Related alerts',
              badge: incident.alerts.length,
              content: <RelatedAlertsTab incident={incident} />,
            },
            {
              id: 'notes',
              label: 'Investigation notes',
              badge: incident.notes.length,
              content: <NotesTab incident={incident} />,
            },
          ];
          if (isAdmin) {
            tabs.push({
              id: 'audit',
              label: 'Audit log',
              content: <AuditLogTab incidentId={incident.id} />,
            });
          }

          return (
            <div className="flex flex-col gap-4">
              <Card className="p-6">
                <div className="flex flex-wrap items-center gap-2">
                  <SeverityBadge severity={incident.severity} />
                  <StatusBadge status={incident.status} />
                </div>
                <h2 className="mt-3 font-display text-xl font-semibold text-text">
                  {incident.title}
                </h2>
              </Card>

              <Card className="p-6">
                <Tabs tabs={tabs} />
              </Card>
            </div>
          );
        }}
      </QueryState>
    </div>
  );
}
