import { QueryClient } from '@tanstack/react-query';
import { ApiError } from '../api/errors';

/**
 * Never retry a 4xx (validation/auth/authorization/not-found/conflict) —
 * repeating the same request produces the same rejection, and blindly
 * retrying a 401 in particular would fight with the refresh-mutex retry
 * already handled once, in full, inside lib/api/client.ts's response
 * interceptor. A genuine network failure or 5xx gets a couple of retries;
 * anything else stops immediately.
 */
function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status !== undefined && error.status < 500) {
    return false;
  }
  return failureCount < 2;
}

/**
 * Global defaults. Per-query `refetchInterval` (dashboard summary/timeline
 * only — see features/dashboard/hooks.ts) is layered on top of this, not
 * a blanket poll: most of the app (event/alert/incident/audit lists) is
 * user-triggered only (page load, filter change, explicit refresh, or
 * invalidation after a mutation) — a SOC table doesn't need to be
 * fighting the analyst for scroll position by re-rendering every few
 * seconds.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: shouldRetry,
      refetchOnWindowFocus: true,
    },
    mutations: {
      retry: false,
    },
  },
});
