import { useQuery } from '@tanstack/react-query';
import * as dashboardApi from '../../lib/api/endpoints/dashboard';
import { queryKeys } from '../../lib/query/queryKeys';
import type {
  DashboardRangeParams,
  DashboardTimelineParams,
  DashboardTopSourcesParams,
  DashboardTrendsParams,
} from '../../lib/api/endpoints/dashboard';

/** The two "should feel live" widgets poll every 60s while their tab is
 *  visible; everything else on the dashboard is range-change/manual-
 *  refresh only — see lib/query/queryClient.ts's header comment for why
 *  this isn't a blanket poll. */
const LIVE_REFETCH_INTERVAL_MS = 60_000;

export function useDashboardSummary(params: DashboardRangeParams) {
  return useQuery({
    queryKey: queryKeys.dashboard.summary(params),
    queryFn: () => dashboardApi.getDashboardSummary(params),
    refetchInterval: LIVE_REFETCH_INTERVAL_MS,
  });
}

export function useDashboardTrends(params: DashboardTrendsParams) {
  return useQuery({
    queryKey: queryKeys.dashboard.trends(params),
    queryFn: () => dashboardApi.getDashboardTrends(params),
  });
}

export function useDashboardSeverityDistribution(params: DashboardRangeParams) {
  return useQuery({
    queryKey: queryKeys.dashboard.severityDistribution(params),
    queryFn: () => dashboardApi.getDashboardSeverityDistribution(params),
  });
}

export function useDashboardTimeline(params: DashboardTimelineParams) {
  return useQuery({
    queryKey: queryKeys.dashboard.timeline(params),
    queryFn: () => dashboardApi.getDashboardTimeline(params),
    refetchInterval: LIVE_REFETCH_INTERVAL_MS,
  });
}

export function useDashboardTopSources(params: DashboardTopSourcesParams) {
  return useQuery({
    queryKey: queryKeys.dashboard.topSources(params),
    queryFn: () => dashboardApi.getDashboardTopSources(params),
  });
}
