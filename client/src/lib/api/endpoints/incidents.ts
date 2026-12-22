import { apiClient } from '../client';
import type {
  AlertSeverity,
  ApiSuccess,
  Incident,
  IncidentDetail,
  IncidentNote,
  IncidentStatus,
  Pagination,
} from '../../../types/api';

export interface ListIncidentsParams {
  status?: IncidentStatus;
  assignedToId?: string;
  createdById?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  limit?: number;
}

export interface ListIncidentsResult {
  incidents: Incident[];
  pagination: Pagination;
}

export async function listIncidents(
  params: ListIncidentsParams = {},
): Promise<ListIncidentsResult> {
  const { data } = await apiClient.get<ApiSuccess<Incident[]>>('/api/incidents', { params });
  return { incidents: data.data, pagination: data.pagination! };
}

export async function getIncidentById(id: string): Promise<IncidentDetail> {
  const { data } = await apiClient.get<ApiSuccess<{ incident: IncidentDetail }>>(
    `/api/incidents/${id}`,
  );
  return data.data.incident;
}

export interface CreateIncidentInput {
  title: string;
  description: string;
  severity: AlertSeverity;
}

/** ADMIN/ANALYST only. Direct creation, not alert-linked — use
 *  promoteAlertToIncident for that path instead. */
export async function createIncident(input: CreateIncidentInput): Promise<Incident> {
  const { data } = await apiClient.post<ApiSuccess<{ incident: Incident }>>(
    '/api/incidents',
    input,
  );
  return data.data.incident;
}

/** ADMIN/ANALYST, except reopening a CLOSED incident (-> INVESTIGATING),
 *  which the backend restricts to ADMIN specifically — the UI must not
 *  assume ANALYST can do this just because it can do every other
 *  transition; see useIncidentPermissions. */
export async function changeIncidentStatus(id: string, status: IncidentStatus): Promise<Incident> {
  const { data } = await apiClient.patch<ApiSuccess<{ incident: Incident }>>(
    `/api/incidents/${id}/status`,
    {
      status,
    },
  );
  return data.data.incident;
}

/** ADMIN/ANALYST only. `userId: null` unassigns. */
export async function assignIncident(id: string, userId: string | null): Promise<Incident> {
  const { data } = await apiClient.patch<ApiSuccess<{ incident: Incident }>>(
    `/api/incidents/${id}/assign`,
    {
      userId,
    },
  );
  return data.data.incident;
}

/** ADMIN/ANALYST only. Append-only — there is no edit/delete endpoint,
 *  and the UI must not imply one exists. */
export async function addIncidentNote(id: string, content: string): Promise<IncidentNote> {
  const { data } = await apiClient.post<ApiSuccess<{ note: IncidentNote }>>(
    `/api/incidents/${id}/notes`,
    {
      content,
    },
  );
  return data.data.note;
}
