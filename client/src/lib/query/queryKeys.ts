import type { ListAlertsParams } from '../api/endpoints/alerts';
import type { ListAuditLogsParams } from '../api/endpoints/auditLogs';
import type {
  DashboardRangeParams,
  DashboardTimelineParams,
  DashboardTopSourcesParams,
  DashboardTrendsParams,
} from '../api/endpoints/dashboard';
import type { ListEventsParams } from '../api/endpoints/events';
import type { ListIncidentsParams } from '../api/endpoints/incidents';
import type { ListUsersParams } from '../api/endpoints/users';

/** One place every query key is built — avoids string-literal drift
 *  between a hook's query and its own (or another feature's) invalidation
 *  call. Params are embedded directly in the key so distinct filter/page
 *  combinations cache independently, matching TanStack Query's own
 *  documented convention. */
export const queryKeys = {
  users: {
    list: (params: ListUsersParams) => ['users', 'list', params] as const,
    detail: (id: string) => ['users', 'detail', id] as const,
  },
  events: {
    list: (params: ListEventsParams) => ['events', 'list', params] as const,
    detail: (id: string) => ['events', 'detail', id] as const,
  },
  alerts: {
    all: ['alerts'] as const,
    list: (params: ListAlertsParams) => ['alerts', 'list', params] as const,
    detail: (id: string) => ['alerts', 'detail', id] as const,
  },
  incidents: {
    all: ['incidents'] as const,
    list: (params: ListIncidentsParams) => ['incidents', 'list', params] as const,
    detail: (id: string) => ['incidents', 'detail', id] as const,
  },
  auditLogs: {
    list: (params: ListAuditLogsParams) => ['auditLogs', 'list', params] as const,
  },
  dashboard: {
    summary: (params: DashboardRangeParams) => ['dashboard', 'summary', params] as const,
    trends: (params: DashboardTrendsParams) => ['dashboard', 'trends', params] as const,
    severityDistribution: (params: DashboardRangeParams) =>
      ['dashboard', 'severityDistribution', params] as const,
    timeline: (params: DashboardTimelineParams) => ['dashboard', 'timeline', params] as const,
    topSources: (params: DashboardTopSourcesParams) => ['dashboard', 'topSources', params] as const,
  },
};
