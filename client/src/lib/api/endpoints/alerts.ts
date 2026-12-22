import { apiClient } from '../client';
import type {
  Alert,
  AlertDetail,
  AlertSeverity,
  AlertStatus,
  ApiSuccess,
  Pagination,
} from '../../../types/api';

export interface ListAlertsParams {
  status?: AlertStatus;
  severity?: AlertSeverity;
  ruleId?: string;
  sourceIp?: string;
  assignedToId?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  limit?: number;
}

export interface ListAlertsResult {
  alerts: Alert[];
  pagination: Pagination;
}

export async function listAlerts(params: ListAlertsParams = {}): Promise<ListAlertsResult> {
  const { data } = await apiClient.get<ApiSuccess<Alert[]>>('/api/alerts', { params });
  return { alerts: data.data, pagination: data.pagination! };
}

export async function getAlertById(id: string): Promise<AlertDetail> {
  const { data } = await apiClient.get<ApiSuccess<{ alert: AlertDetail }>>(`/api/alerts/${id}`);
  return data.data.alert;
}

/** ADMIN/ANALYST only. The backend re-validates the transition against
 *  ALERT_TRANSITIONS server-side regardless of what the UI offered — this
 *  call can still legitimately come back 409 if another analyst changed
 *  the status first. */
export async function changeAlertStatus(id: string, status: AlertStatus): Promise<Alert> {
  const { data } = await apiClient.patch<ApiSuccess<{ alert: Alert }>>(`/api/alerts/${id}/status`, {
    status,
  });
  return data.data.alert;
}

/** ADMIN/ANALYST only. `userId: null` unassigns. */
export async function assignAlert(id: string, userId: string | null): Promise<Alert> {
  const { data } = await apiClient.patch<ApiSuccess<{ alert: Alert }>>(`/api/alerts/${id}/assign`, {
    userId,
  });
  return data.data.alert;
}

export interface PromoteAlertResult {
  incidentId: string;
  incidentCreated: boolean;
}

/** ADMIN/ANALYST only. Idempotent — promoting an already-promoted alert
 *  returns its existing incident rather than erroring. */
export async function promoteAlertToIncident(id: string): Promise<PromoteAlertResult> {
  const { data } = await apiClient.post<ApiSuccess<PromoteAlertResult>>(
    `/api/alerts/${id}/promote-to-incident`,
  );
  return data.data;
}
