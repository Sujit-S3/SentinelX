import { AlertIcon, CriticalIcon, InfoIcon, WarningIcon } from './icons';
import type { AlertSeverity } from '../types/api';

const SEVERITY_CONFIG: Record<
  AlertSeverity,
  { label: string; text: string; bg: string; border: string; Icon: typeof InfoIcon }
> = {
  LOW: {
    label: 'Low',
    text: 'text-low',
    bg: 'bg-low-soft',
    border: 'border-low/25',
    Icon: InfoIcon,
  },
  MEDIUM: {
    label: 'Medium',
    text: 'text-medium',
    bg: 'bg-medium-soft',
    border: 'border-medium/25',
    Icon: WarningIcon,
  },
  HIGH: {
    label: 'High',
    text: 'text-high',
    bg: 'bg-high-soft',
    border: 'border-high/25',
    Icon: AlertIcon,
  },
  CRITICAL: {
    label: 'Critical',
    text: 'text-critical',
    bg: 'bg-critical-soft',
    border: 'border-critical/25',
    Icon: CriticalIcon,
  },
};

/** Severity is never communicated by color alone: every badge carries its
 *  own text label and a distinct icon shape (info circle -> warning
 *  triangle -> bold triangle -> octagon) that still reads correctly for
 *  colorblind users or in a screenshot printed in grayscale. */
export function SeverityBadge({
  severity,
  className = '',
}: {
  severity: AlertSeverity;
  className?: string;
}) {
  const config = SEVERITY_CONFIG[severity];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium ${config.text} ${config.bg} ${config.border} ${className}`}
    >
      <config.Icon className="shrink-0" />
      {config.label}
    </span>
  );
}
