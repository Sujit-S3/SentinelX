import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as eventsApi from '../../lib/api/endpoints/events';
import { queryKeys } from '../../lib/query/queryKeys';
import type { CreateEventInput, ListEventsParams } from '../../lib/api/endpoints/events';

export function useEvents(params: ListEventsParams) {
  return useQuery({
    queryKey: queryKeys.events.list(params),
    queryFn: () => eventsApi.listEvents(params),
  });
}

export function useEvent(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.events.detail(id ?? ''),
    queryFn: () => eventsApi.getEventById(id!),
    enabled: !!id,
  });
}

export function useCreateEvent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateEventInput) => eventsApi.createEvent(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['events', 'list'] });
    },
  });
}
