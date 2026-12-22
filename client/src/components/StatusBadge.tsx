import type { AlertStatus, IncidentStatus } from '../types/api';

type Status = AlertStatus | IncidentStatus;

/** Status uses its own accent tone rather than a parallel color set per
 *  status (open=critical attention, in-progress=accent gold, resolved=
 *  primary/emerald, closed=neutral) — one fewer thing for the color audit
 *  to track. `accent` is deliberately gold/amber, not teal/cyan — see
 *  index.css's design-token header comment. */
const STATUS_CONFIG: Record<Status, { label: string; text: string; bg: string; border: string }> = {
  OPEN: {
    label: 'Open',
    text: 'text-critical',
    bg: 'bg-critical-soft',
    border: 'border-critical/25',
  },
  ACKNOWLEDGED: {
    label: 'Acknowledged',
    text: 'text-accent',
    bg: 'bg-accent-soft',
    border: 'border-accent/25',
  },
  INVESTIGATING: {
    label: 'Investigating',
    text: 'text-accent',
    bg: 'bg-accent-soft',
    border: 'border-accent/25',
  },
  CONTAINED: {
    label: 'Contained',
    text: 'text-accent',
    bg: 'bg-accent-soft',
    border: 'border-accent/25',
  },
  RESOLVED: {
    label: 'Resolved',
    text: 'text-primary',
    bg: 'bg-primary-soft',
    border: 'border-primary/25',
  },
  FALSE_POSITIVE: {
    label: 'False positive',
    text: 'text-muted',
    bg: 'bg-border/30',
    border: 'border-border-strong',
  },
  CLOSED: {
    label: 'Closed',
    text: 'text-muted',
    bg: 'bg-border/30',
    border: 'border-border-strong',
  },
};

/** Covers both AlertStatus and IncidentStatus — their string values don't
 *  collide except OPEN, which means the same thing in both. Text label is
 *  always present; color is a reinforcing cue, never the sole signal. */
export function StatusBadge({ status, className = '' }: { status: Status; className?: string }) {
  const config = STATUS_CONFIG[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium ${config.text} ${config.bg} ${config.border} ${className}`}
    >
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      {config.label}
    </span>
  );
}
