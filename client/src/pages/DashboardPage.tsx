import { useMemo, useState } from 'react';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { PageHeader } from '../components/PageHeader';
import { QueryState } from '../components/QueryState';
import { ChartSkeleton, KpiCardSkeleton } from '../components/Skeleton';
import { RefreshIcon } from '../components/icons';
import { DateRangeControl } from '../features/dashboard/DateRangeControl';
import { computeRange, type RangePreset } from '../features/dashboard/rangePresets';
import {
  useDashboardSeverityDistribution,
  useDashboardSummary,
  useDashboardTimeline,
  useDashboardTopSources,
  useDashboardTrends,
} from '../features/dashboard/hooks';
import { SeverityChart } from '../features/dashboard/SeverityChart';
import { SummaryCards } from '../features/dashboard/SummaryCards';
import { TimelineFeed } from '../features/dashboard/TimelineFeed';
import { TopSourcesTable } from '../features/dashboard/TopSourcesTable';
import { TrendsChart } from '../features/dashboard/TrendsChart';

const TIMELINE_LIMIT = 15;
const TOP_SOURCES_LIMIT = 10;

export function DashboardPage() {
  const [preset, setPreset] = useState<RangePreset>('24h');
  const range = useMemo(() => computeRange(preset), [preset]);

  const summaryQuery = useDashboardSummary(range);
  const trendsQuery = useDashboardTrends(range);
  const severityQuery = useDashboardSeverityDistribution(range);
  const timelineQuery = useDashboardTimeline({ ...range, limit: TIMELINE_LIMIT });
  const topSourcesQuery = useDashboardTopSources({ ...range, limit: TOP_SOURCES_LIMIT });

  function refreshAll() {
    void summaryQuery.refetch();
    void trendsQuery.refetch();
    void severityQuery.refetch();
    void timelineQuery.refetch();
    void topSourcesQuery.refetch();
  }

  return (
    <div>
      <PageHeader
        title="Dashboard"
        description="Real-time security operations overview"
        actions={
          <>
            <DateRangeControl value={preset} onChange={setPreset} />
            <Button variant="secondary" onClick={refreshAll}>
              <RefreshIcon />
              Refresh
            </Button>
          </>
        }
      />

      <QueryState
        isLoading={summaryQuery.isLoading}
        isError={summaryQuery.isError}
        error={summaryQuery.error}
        data={summaryQuery.data}
        onRetry={() => void summaryQuery.refetch()}
        skeleton={
          <div className="grid grid-cols-1 gap-4 xs:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            {Array.from({ length: 6 }).map((_, i) => (
              <KpiCardSkeleton key={i} />
            ))}
          </div>
        }
      >
        {(summary) => <SummaryCards summary={summary} trends={trendsQuery.data} />}
      </QueryState>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="p-4 sm:p-5 xl:col-span-2">
          <h2 className="mb-3 font-display text-sm font-semibold text-text">Activity trends</h2>
          <QueryState
            isLoading={trendsQuery.isLoading}
            isError={trendsQuery.isError}
            error={trendsQuery.error}
            data={trendsQuery.data}
            onRetry={() => void trendsQuery.refetch()}
            skeleton={<ChartSkeleton />}
            isEmpty={(d) =>
              d.points.every(
                (p) => p.eventCount + p.alertCount + p.incidentCount + p.failedLoginCount === 0,
              )
            }
            emptyMessage="No security events detected in the selected time range."
          >
            {(trends) => <TrendsChart trends={trends} />}
          </QueryState>
        </Card>

        <Card className="p-4 sm:p-5">
          <h2 className="mb-3 font-display text-sm font-semibold text-text">Alerts by severity</h2>
          <QueryState
            isLoading={severityQuery.isLoading}
            isError={severityQuery.isError}
            error={severityQuery.error}
            data={severityQuery.data}
            onRetry={() => void severityQuery.refetch()}
            skeleton={<ChartSkeleton height="h-52" />}
            isEmpty={(d) => d.distribution.every((s) => s.count === 0)}
            emptyMessage="No alerts in the selected time range."
          >
            {(distribution) => <SeverityChart distribution={distribution} />}
          </QueryState>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card className="p-4 sm:p-5">
          <h2 className="mb-3 font-display text-sm font-semibold text-text">Recent activity</h2>
          <QueryState
            isLoading={timelineQuery.isLoading}
            isError={timelineQuery.isError}
            error={timelineQuery.error}
            data={timelineQuery.data}
            onRetry={() => void timelineQuery.refetch()}
            loadingLabel="Loading recent activity…"
            isEmpty={(d) => d.entries.length === 0}
            emptyMessage="All clear — no recent activity in the selected time range."
          >
            {(timeline) => <TimelineFeed timeline={timeline} />}
          </QueryState>
        </Card>

        <Card className="p-4 sm:p-5">
          <h2 className="mb-3 font-display text-sm font-semibold text-text">Top source IPs</h2>
          <QueryState
            isLoading={topSourcesQuery.isLoading}
            isError={topSourcesQuery.isError}
            error={topSourcesQuery.error}
            data={topSourcesQuery.data}
            onRetry={() => void topSourcesQuery.refetch()}
            loadingLabel="Loading top sources…"
            isEmpty={(d) => d.sources.length === 0}
            emptyMessage="No source IP activity in the selected time range."
          >
            {(topSources) => <TopSourcesTable topSources={topSources} />}
          </QueryState>
        </Card>
      </div>
    </div>
  );
}
