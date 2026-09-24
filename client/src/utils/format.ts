const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'medium',
});

/** Every timestamp from the API is an ISO 8601 UTC string — this renders
 *  it in the viewer's local timezone (the browser's `Intl` default),
 *  which is the correct UX choice even though the backend's own semantics
 *  are UTC-internal (see docs/architecture.md's dashboard timezone
 *  section) — analysts read wall-clock time locally, not UTC offsets. */
export function formatDateTime(iso: string): string {
  return dateTimeFormatter.format(new Date(iso));
}

export function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const diffSeconds = Math.round(diffMs / 1000);
  const abs = Math.abs(diffSeconds);

  if (abs < 60) return 'just now';
  const diffMinutes = Math.round(diffSeconds / 60);
  if (Math.abs(diffMinutes) < 60) return relative(diffMinutes, 'minute');
  const diffHours = Math.round(diffMinutes / 60);
  if (Math.abs(diffHours) < 24) return relative(diffHours, 'hour');
  const diffDays = Math.round(diffHours / 24);
  return relative(diffDays, 'day');
}

const relativeFormatter = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

function relative(value: number, unit: Intl.RelativeTimeFormatUnit): string {
  return relativeFormatter.format(-value, unit);
}

export function formatMetadata(metadata: Record<string, unknown>): string {
  const keys = Object.keys(metadata);
  if (keys.length === 0) return '—';
  return JSON.stringify(metadata, null, 2);
}
