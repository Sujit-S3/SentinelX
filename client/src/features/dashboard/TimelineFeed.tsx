import { SeverityBadge } from '../../components/SeverityBadge';
import { formatRelativeTime } from '../../utils/format';
import type { DashboardTimeline, TimelineSource } from '../../types/api';

const SOURCE_LABEL: Record<TimelineSource, string> = {
  SecurityEvent: 'Event',
  Alert: 'Alert',
  Incident: 'Incident',
};

const SEVERITY_DOT: Record<string, string> = {
  LOW: 'bg-low',
  MEDIUM: 'bg-medium',
  HIGH: 'bg-high',
  CRITICAL: 'bg-critical',
};

/** A vertical rail with a colored node per entry reads as an escalation
 *  timeline rather than a plain list — the line itself never carries
 *  meaning on its own, severity is still spelled out via SeverityBadge. */
export function TimelineFeed({ timeline }: { timeline: DashboardTimeline }) {
  return (
    <ul className="relative flex flex-col">
      {timeline.entries.map((entry, index) => (
        <li
          key={`${entry.source}-${entry.referenceId}`}
          className="relative flex gap-3 pb-5 last:pb-0"
        >
          {index < timeline.entries.length - 1 && (
            <span className="absolute left-[5px] top-3 h-full w-px bg-border" />
          )}
          <span
            className={`relative mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ring-4 ring-surface ${SEVERITY_DOT[entry.severity]}`}
          />
          <div className="min-w-0 flex-1 pb-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <SeverityBadge severity={entry.severity} />
              <time dateTime={entry.timestamp} className="text-xs text-muted">
                {formatRelativeTime(entry.timestamp)}
              </time>
            </div>
            <p className="mt-1.5 truncate text-sm text-text">{entry.summary}</p>
            <p className="mt-0.5 text-xs text-muted">
              {SOURCE_LABEL[entry.source]} &middot; {entry.type}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}
