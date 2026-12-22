import { apiClient } from '../client';
import type {
  AlertSeverity,
  ApiSuccess,
  EventType,
  Pagination,
  SecurityEvent,
} from '../../../types/api';

export interface ListEventsParams {
  type?: EventType;
  /** Filters the authoritative severity column only. */
  severity?: AlertSeverity;
  sourceIp?: string;
  userId?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  limit?: number;
}

export interface ListEventsResult {
  events: SecurityEvent[];
  pagination: Pagination;
}

export async function listEvents(params: ListEventsParams = {}): Promise<ListEventsResult> {
  const { data } = await apiClient.get<ApiSuccess<SecurityEvent[]>>('/api/events', { params });
  return { events: data.data, pagination: data.pagination! };
}

export async function getEventById(id: string): Promise<SecurityEvent> {
  const { data } = await apiClient.get<ApiSuccess<{ event: SecurityEvent }>>(`/api/events/${id}`);
  return data.data.event;
}

export interface CreateEventInput {
  type: EventType;
  /** Provisional only — the authoritative severity is always LOW for a
   *  manually-created event; see the Phase 4 severity trust boundary in
   *  docs/architecture.md. This field is never presented in the UI as a
   *  way to set the "real" severity. */
  sourceReportedSeverity?: AlertSeverity;
  sourceIp?: string;
  userId?: string;
  metadata?: Record<string, unknown>;
}

/** ADMIN/ANALYST only. */
export async function createEvent(input: CreateEventInput): Promise<SecurityEvent> {
  const { data } = await apiClient.post<ApiSuccess<{ event: SecurityEvent }>>('/api/events', input);
  return data.data.event;
}
