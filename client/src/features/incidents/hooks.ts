import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as incidentsApi from '../../lib/api/endpoints/incidents';
import { queryKeys } from '../../lib/query/queryKeys';
import type { CreateIncidentInput, ListIncidentsParams } from '../../lib/api/endpoints/incidents';
import type { IncidentStatus } from '../../types/api';

export function useIncidents(params: ListIncidentsParams) {
  return useQuery({
    queryKey: queryKeys.incidents.list(params),
    queryFn: () => incidentsApi.listIncidents(params),
  });
}

export function useIncident(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.incidents.detail(id ?? ''),
    queryFn: () => incidentsApi.getIncidentById(id!),
    enabled: !!id,
  });
}

export function useCreateIncident() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateIncidentInput) => incidentsApi.createIncident(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.incidents.all });
    },
  });
}

/** Server-confirmed, not optimistic — same reasoning as useChangeAlertStatus. */
export function useChangeIncidentStatus(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (status: IncidentStatus) => incidentsApi.changeIncidentStatus(id, status),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.incidents.detail(id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.incidents.all });
    },
  });
}

export function useAssignIncident(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string | null) => incidentsApi.assignIncident(id, userId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.incidents.detail(id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.incidents.all });
    },
  });
}

/** Notes are append-only — no update/delete mutation exists here because
 *  the backend has no such endpoint (see docs/architecture.md). */
export function useAddIncidentNote(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (content: string) => incidentsApi.addIncidentNote(id, content),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.incidents.detail(id) });
    },
  });
}
