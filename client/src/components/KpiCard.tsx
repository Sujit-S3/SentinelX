import type { ComponentType } from 'react';
import { Card } from './Card';
import { Sparkline } from './Sparkline';
import { TrendDownIcon, TrendFlatIcon, TrendUpIcon, type IconProps } from './icons';

export type KpiTone = 'primary' | 'critical' | 'warning' | 'neutral';

const TONE_TILE_CLASSES: Record<KpiTone, string> = {
  primary: 'bg-primary-soft text-primary',
  critical: 'bg-critical-soft text-critical',
  warning: 'bg-medium-soft text-medium',
  neutral: 'bg-border/50 text-muted',
};

const TONE_VALUE_CLASSES: Record<KpiTone, string> = {
  primary: 'text-text',
  critical: 'text-critical',
  warning: 'text-medium',
  neutral: 'text-text',
};

export interface KpiTrend {
  direction: 'up' | 'down' | 'flat';
  percent: number;
  /** Which direction counts as "good" for coloring the badge — `null` means
   *  the metric carries no inherent value judgment (e.g. raw event volume). */
  goodDirection: 'up' | 'down' | null;
}

function TrendBadge({ trend }: { trend: KpiTrend }) {
  const Icon =
    trend.direction === 'up'
      ? TrendUpIcon
      : trend.direction === 'down'
        ? TrendDownIcon
        : TrendFlatIcon;
  const isNeutral = trend.goodDirection === null || trend.direction === 'flat';
  const isGood = trend.direction === trend.goodDirection;
  const colorClass = isNeutral
    ? 'text-muted bg-border/40'
    : isGood
      ? 'text-low bg-low-soft'
      : 'text-critical bg-critical-soft';

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium tabular-nums ${colorClass}`}
    >
      <Icon className="h-3 w-3" />
      {trend.percent.toFixed(0)}%
    </span>
  );
}

interface KpiCardProps {
  label: string;
  value: string;
  icon: ComponentType<IconProps>;
  tone?: KpiTone;
  trend?: KpiTrend | null;
  sparklineData?: number[] | null;
  sparklineColor?: string;
  contextLabel?: string;
}

/** The dashboard's primary showcase element — see docs' Phase 10 "KPI
 *  cards" requirement for the varied-hierarchy rationale: cards default to
 *  a neutral tone and only take on critical/warning coloring when the
 *  caller has already judged the underlying count worth flagging (e.g.
 *  criticalAlerts > 0), so an all-zero dashboard reads as calm, not alarming. */
export function KpiCard({
  label,
  value,
  icon: Icon,
  tone = 'neutral',
  trend,
  sparklineData,
  sparklineColor,
  contextLabel,
}: KpiCardProps) {
  return (
    <Card className="flex flex-col gap-3 p-5 transition-shadow hover:shadow-md">
      <div className="flex items-start justify-between">
        <span
          className={`inline-flex h-9 w-9 items-center justify-center rounded-lg ${TONE_TILE_CLASSES[tone]}`}
        >
          <Icon className="h-[18px] w-[18px]" />
        </span>
        {trend && <TrendBadge trend={trend} />}
      </div>

      <div>
        <p
          className={`font-display text-[28px] font-semibold leading-none tabular-nums ${TONE_VALUE_CLASSES[tone]}`}
        >
          {value}
        </p>
        <p className="mt-1.5 text-sm text-text-secondary">{label}</p>
      </div>

      {sparklineData && sparklineData.length > 1 && sparklineColor && (
        <Sparkline data={sparklineData} color={sparklineColor} className="h-8 w-full" />
      )}
      {contextLabel && <p className="text-xs uppercase tracking-wide text-muted">{contextLabel}</p>}
    </Card>
  );
}
