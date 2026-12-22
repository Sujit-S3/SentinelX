import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { SelectField, TextField } from '../components/form';
import { Pagination } from '../components/Pagination';
import { PageHeader } from '../components/PageHeader';
import { QueryState } from '../components/QueryState';
import { TableSkeleton } from '../components/Skeleton';
import { SeverityBadge } from '../components/SeverityBadge';
import { useEvents } from '../features/events/hooks';
import { formatDateTime } from '../utils/format';
import type { AlertSeverity, EventType, SecurityEvent } from '../types/api';

const EVENT_TYPES: EventType[] = [
  'LOGIN_SUCCESS',
  'LOGIN_FAILURE',
  'MULTIPLE_FAILED_LOGINS',
  'SUSPICIOUS_IP',
  'SUSPICIOUS_DOMAIN',
  'PRIVILEGE_CHANGE',
  'UNUSUAL_ACCESS',
  'API_ABUSE',
  'RATE_LIMIT_TRIGGERED',
];

const SEVERITIES: AlertSeverity[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

const columns: DataTableColumn<SecurityEvent>[] = [
  {
    key: 'severity',
    header: 'Severity',
    sticky: true,
    render: (row) => <SeverityBadge severity={row.severity} />,
  },
  {
    key: 'type',
    header: 'Type',
    render: (row) => <span className="font-mono text-xs">{row.type}</span>,
  },
  {
    key: 'sourceIp',
    header: 'Source IP',
    render: (row) => <span className="font-mono text-xs">{row.sourceIp}</span>,
  },
  {
    key: 'createdAt',
    header: 'Time',
    render: (row) => <span className="text-text-secondary">{formatDateTime(row.createdAt)}</span>,
  },
];

export function EventsPage() {
  const navigate = useNavigate();
  const [type, setType] = useState<EventType | ''>('');
  const [severity, setSeverity] = useState<AlertSeverity | ''>('');
  const [sourceIp, setSourceIp] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [page, setPage] = useState(1);

  const hasFilters = !!(type || severity || sourceIp || startDate || endDate);

  const query = useEvents({
    type: type || undefined,
    severity: severity || undefined,
    sourceIp: sourceIp || undefined,
    startDate: startDate ? new Date(startDate).toISOString() : undefined,
    endDate: endDate ? new Date(endDate).toISOString() : undefined,
    page,
    limit: 50,
  });

  function resetFilters() {
    setType('');
    setSeverity('');
    setSourceIp('');
    setStartDate('');
    setEndDate('');
    setPage(1);
  }

  return (
    <div>
      <PageHeader
        title="Security Events"
        description="The raw event stream that feeds detection."
      />

      <Card className="mb-4 flex flex-wrap items-end gap-3 p-4">
        <SelectField
          label="Type"
          value={type}
          onChange={(e) => {
            setType(e.target.value as EventType | '');
            setPage(1);
          }}
          className="w-full sm:w-52"
        >
          <option value="">All types</option>
          {EVENT_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Severity"
          value={severity}
          onChange={(e) => {
            setSeverity(e.target.value as AlertSeverity | '');
            setPage(1);
          }}
          className="w-full sm:w-40"
        >
          <option value="">All severities</option>
          {SEVERITIES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </SelectField>
        <TextField
          label="Source IP"
          value={sourceIp}
          onChange={(e) => {
            setSourceIp(e.target.value);
            setPage(1);
          }}
          placeholder="203.0.113.7"
          className="w-full sm:w-44"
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
          isEmpty={(d) => d.events.length === 0}
          emptyMessage={
            hasFilters
              ? 'Nothing matched the selected filters.'
              : 'No security events detected yet.'
          }
          emptyAction={
            hasFilters ? (
              <Button variant="ghost" size="sm" onClick={resetFilters}>
                Clear filters
              </Button>
            ) : undefined
          }
        >
          {(result) => (
            <>
              <DataTable
                columns={columns}
                rows={result.events}
                getRowKey={(row) => row.id}
                onRowActivate={(row) => void navigate(`/events/${row.id}`)}
              />
              <Pagination pagination={result.pagination} onPageChange={setPage} />
            </>
          )}
        </QueryState>
      </Card>
    </div>
  );
}
