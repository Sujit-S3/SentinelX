import { apiClient } from '../client';
import type {
  ApiSuccess,
  DashboardInterval,
  DashboardSeverityDistribution,
  DashboardSummary,
  DashboardTimeline,
  DashboardTopSources,
  DashboardTrends,
} from '../../../types/api';

/** Shared by every dashboard endpoint — omit both for the backend's own
 *  default (last 24 hours); the frontend never computes or assumes a
 *  default range itself, the backend is authoritative for that too. */
export interface DashboardRangeParams {
  startDate?: string;
  endDate?: string;
}

export async function getDashboardSummary(params: DashboardRangeParams): Promise<DashboardSummary> {
  const { data } = await apiClient.get<ApiSuccess<DashboardSummary>>('/api/dashboard/summary', {
    params,
  });
  return data.data;
}

export interface DashboardTrendsParams extends DashboardRangeParams {
  interval?: DashboardInterval;
}

export async function getDashboardTrends(params: DashboardTrendsParams): Promise<DashboardTrends> {
  const { data } = await apiClient.get<ApiSuccess<DashboardTrends>>('/api/dashboard/trends', {
    params,
  });
  return data.data;
}

export async function getDashboardSeverityDistribution(
  params: DashboardRangeParams,
): Promise<DashboardSeverityDistribution> {
  const { data } = await apiClient.get<ApiSuccess<DashboardSeverityDistribution>>(
    '/api/dashboard/severity-distribution',
    { params },
  );
  return data.data;
}

export interface DashboardTimelineParams extends DashboardRangeParams {
  limit?: number;
}

export async function getDashboardTimeline(
  params: DashboardTimelineParams,
): Promise<DashboardTimeline> {
  const { data } = await apiClient.get<ApiSuccess<DashboardTimeline>>('/api/dashboard/timeline', {
    params,
  });
  return data.data;
}

export interface DashboardTopSourcesParams extends DashboardRangeParams {
  limit?: number;
}

export async function getDashboardTopSources(
  params: DashboardTopSourcesParams,
): Promise<DashboardTopSources> {
  const { data } = await apiClient.get<ApiSuccess<DashboardTopSources>>(
    '/api/dashboard/top-sources',
    { params },
  );
  return data.data;
}
