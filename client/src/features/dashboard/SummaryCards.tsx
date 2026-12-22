import { KpiCard, type KpiTone, type KpiTrend } from '../../components/KpiCard';
import {
  ActivityIcon,
  AlertIcon,
  BellIcon,
  LockIcon,
  MapPinIcon,
  ShieldIcon,
} from '../../components/icons';
import { useChartColors } from './chartColors';
import { computeTrend } from './trend';
import type { DashboardSummary, DashboardTrends } from '../../types/api';

const numberFormatter = new Intl.NumberFormat();

function toKpiTrend(series: number[], goodDirection: 'up' | 'down' | null): KpiTrend | null {
  const trend = computeTrend(series);
  if (!trend) return null;
  return { ...trend, goodDirection };
}

/**
 * The six metrics the brief calls out by name — deliberately not all
 * seven DashboardSummary fields (resolvedAlerts is visible elsewhere, see
 * AlertsPage's status filter). Only totalEvents/failedLogins get a
 * sparkline+trend: they're the only two with a genuine per-bucket series
 * in DashboardTrends. criticalAlerts/activeIncidents/suspiciousIps/
 * openAlerts are current-state or non-bucketed counts — inventing a trend
 * for them would mean fabricating data, so they show a plain context
 * label instead (see docs' Phase 10 "no fabricated data" requirement).
 */
export function SummaryCards({
  summary,
  trends,
}: {
  summary: DashboardSummary;
  trends: DashboardTrends | undefined;
}) {
  const palette = useChartColors();

  const eventSeries = trends?.points.map((p) => p.eventCount) ?? [];
  const failedLoginSeries = trends?.points.map((p) => p.failedLoginCount) ?? [];

  const criticalTone: KpiTone = summary.criticalAlerts > 0 ? 'critical' : 'neutral';
  const incidentTone: KpiTone = summary.activeIncidents > 0 ? 'critical' : 'neutral';
  const failedLoginTone: KpiTone = summary.failedLogins > 0 ? 'warning' : 'neutral';
  const suspiciousTone: KpiTone = summary.suspiciousIps > 0 ? 'warning' : 'neutral';
  const openAlertTone: KpiTone = summary.openAlerts > 0 ? 'warning' : 'neutral';

  return (
    <div className="grid grid-cols-1 gap-4 xs:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
      <KpiCard
        label="Total events"
        value={numberFormatter.format(summary.totalEvents)}
        icon={ActivityIcon}
        tone="primary"
        trend={toKpiTrend(eventSeries, null)}
        sparklineData={eventSeries}
        sparklineColor={palette.primary}
        contextLabel="Selected range"
      />
      <KpiCard
        label="Critical alerts"
        value={numberFormatter.format(summary.criticalAlerts)}
        icon={AlertIcon}
        tone={criticalTone}
        contextLabel="Selected range"
      />
      <KpiCard
        label="Active incidents"
        value={numberFormatter.format(summary.activeIncidents)}
        icon={ShieldIcon}
        tone={incidentTone}
        contextLabel="Current snapshot"
      />
      <KpiCard
        label="Failed logins"
        value={numberFormatter.format(summary.failedLogins)}
        icon={LockIcon}
        tone={failedLoginTone}
        trend={toKpiTrend(failedLoginSeries, 'down')}
        sparklineData={failedLoginSeries}
        sparklineColor={palette.medium}
        contextLabel="Selected range"
      />
      <KpiCard
        label="Suspicious IPs"
        value={numberFormatter.format(summary.suspiciousIps)}
        icon={MapPinIcon}
        tone={suspiciousTone}
        contextLabel="Selected range"
      />
      <KpiCard
        label="Open alerts"
        value={numberFormatter.format(summary.openAlerts)}
        icon={BellIcon}
        tone={openAlertTone}
        contextLabel="Current snapshot"
      />
    </div>
  );
}
