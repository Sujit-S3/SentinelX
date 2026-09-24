import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as alertsApi from '../../lib/api/endpoints/alerts';
import { queryKeys } from '../../lib/query/queryKeys';
import type { ListAlertsParams } from '../../lib/api/endpoints/alerts';
import type { AlertStatus } from '../../types/api';

export function useAlerts(params: ListAlertsParams) {
  return useQuery({
    queryKey: queryKeys.alerts.list(params),
    queryFn: () => alertsApi.listAlerts(params),
  });
}

export function useAlert(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.alerts.detail(id ?? ''),
    queryFn: () => alertsApi.getAlertById(id!),
    enabled: !!id,
  });
}

/** Prefer the server-confirmed result over an optimistic one for security
 *  state transitions (see docs/architecture.md's concurrency guarantees —
 *  a status change can legitimately 409 if another analyst got there
 *  first): invalidate-and-refetch rather than writing an assumed next
 *  state into the cache. */
export function useChangeAlertStatus(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (status: AlertStatus) => alertsApi.changeAlertStatus(id, status),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.alerts.detail(id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.alerts.all });
    },
  });
}

export function useAssignAlert(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string | null) => alertsApi.assignAlert(id, userId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.alerts.detail(id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.alerts.all });
    },
  });
}

export function usePromoteAlert(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => alertsApi.promoteAlertToIncident(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.alerts.detail(id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.alerts.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.incidents.all });
    },
  });
}
