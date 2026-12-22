import type { ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { Card } from '../components/Card';
import { PageHeader } from '../components/PageHeader';
import { QueryState } from '../components/QueryState';
import { SeverityBadge } from '../components/SeverityBadge';
import { ChevronDownIcon } from '../components/icons';
import { useEvent } from '../features/events/hooks';
import { formatDateTime, formatMetadata } from '../utils/format';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt>
      <dd className="mt-1 text-sm text-text">{children}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="p-6">
      <h3 className="mb-4 font-display text-sm font-semibold text-text">{title}</h3>
      {children}
    </Card>
  );
}

export function EventDetailPage() {
  const { id } = useParams<{ id: string }>();
  const query = useEvent(id);

  return (
    <div>
      <PageHeader
        title="Event detail"
        description="Full detection context for a single security event."
      />
      <QueryState
        isLoading={query.isLoading}
        isError={query.isError}
        error={query.error}
        data={query.data}
        onRetry={() => void query.refetch()}
        loadingLabel="Loading event…"
      >
        {(event) => (
          <div className="flex flex-col gap-4">
            <Section title="Event overview">
              <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <Field label="Type">
                  <span className="font-mono text-xs">{event.type}</span>
                </Field>
                <Field label="Severity (authoritative)">
                  <SeverityBadge severity={event.severity} />
                </Field>
                <Field label="Recorded">{formatDateTime(event.createdAt)}</Field>
                <Field label="Source IP">
                  <span className="font-mono text-xs">{event.sourceIp}</span>
                </Field>
                <Field label="Location">
                  {[event.geoCity, event.geoCountry].filter(Boolean).join(', ') || 'Unknown'}
                </Field>
                <Field label="User agent">
                  <span className="break-all">{event.userAgent ?? '—'}</span>
                </Field>
              </dl>
            </Section>

            <Section title="User context">
              <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Associated user ID">
                  {event.userId ?? 'No authenticated user associated'}
                </Field>
                <Field label="Source-reported severity">
                  {event.sourceReportedSeverity ? (
                    <span className="flex items-center gap-2">
                      <SeverityBadge severity={event.sourceReportedSeverity} />
                      <span className="text-xs text-muted">(provisional, non-authoritative)</span>
                    </span>
                  ) : (
                    '—'
                  )}
                </Field>
              </dl>
            </Section>

            <Card className="p-6">
              <details className="group">
                <summary className="flex cursor-pointer list-none items-center justify-between font-display text-sm font-semibold text-text">
                  Raw event metadata
                  <ChevronDownIcon className="transition-transform group-open:rotate-180" />
                </summary>
                <pre className="scrollbar-thin mt-4 overflow-x-auto rounded-md bg-surface-elevated p-3 font-mono text-xs text-text-secondary">
                  {formatMetadata(event.metadata)}
                </pre>
              </details>
            </Card>
          </div>
        )}
      </QueryState>
    </div>
  );
}
