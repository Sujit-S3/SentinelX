import type { ReactNode } from 'react';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';
import { LoadingState } from './LoadingState';

interface QueryStateProps<T> {
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  data: T | undefined;
  onRetry?: () => void;
  loadingLabel?: string;
  /** A skeleton matching the final component's geometry — preferred over
   *  the generic spinner fallback wherever one has been built for the
   *  page (see components/Skeleton.tsx presets). */
  skeleton?: ReactNode;
  isEmpty?: (data: T) => boolean;
  emptyMessage?: string;
  emptyAction?: ReactNode;
  children: (data: T) => ReactNode;
}

/**
 * The one place every page/data component routes its loading/error/empty/
 * success rendering through — see docs' Phase 9 report for why this
 * exists: every major page must explicitly handle all four states, never
 * a blank screen and never fabricated placeholder data for "empty."
 */
export function QueryState<T>({
  isLoading,
  isError,
  error,
  data,
  onRetry,
  loadingLabel,
  skeleton,
  isEmpty,
  emptyMessage = 'Nothing to show.',
  emptyAction,
  children,
}: QueryStateProps<T>) {
  if (isLoading) return skeleton ?? <LoadingState label={loadingLabel} />;
  if (isError) return <ErrorState error={error} onRetry={onRetry} />;
  if (data === undefined) return skeleton ?? <LoadingState label={loadingLabel} />;
  if (isEmpty?.(data)) return <EmptyState message={emptyMessage} action={emptyAction} />;
  return <>{children(data)}</>;
}
