import { apiClient } from '../client';
import type { ApiSuccess, AuditLog, Pagination } from '../../../types/api';

export interface ListAuditLogsParams {
  action?: string;
  resourceType?: string;
  resourceId?: string;
  actorId?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  limit?: number;
}

export interface ListAuditLogsResult {
  logs: AuditLog[];
  pagination: Pagination;
}

/** ADMIN only — the backend rejects ANALYST/VIEWER with 403. */
export async function listAuditLogs(
  params: ListAuditLogsParams = {},
): Promise<ListAuditLogsResult> {
  const { data } = await apiClient.get<ApiSuccess<AuditLog[]>>('/api/audit-logs', { params });
  return { logs: data.data, pagination: data.pagination! };
}
