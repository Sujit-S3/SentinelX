import { ApiError } from '../lib/api/errors';
import { AlertIcon } from './icons';
import { Button } from './Button';

function describe(error: unknown): { title: string; detail: string } {
  if (!(error instanceof ApiError)) {
    return { title: 'Something went wrong', detail: 'An unexpected error occurred.' };
  }

  if (error.isNetworkError) {
    return { title: 'Cannot reach the server', detail: error.message };
  }

  switch (error.status) {
    case 400:
      return { title: 'Invalid request', detail: error.message };
    case 401:
      return { title: 'Session expired', detail: 'Please sign in again.' };
    case 403:
      return { title: 'Access denied', detail: "You don't have permission to view this." };
    case 404:
      return { title: 'Not found', detail: error.message };
    case 409:
      return { title: 'Conflict', detail: error.message };
    case 429:
      return {
        title: 'Too many requests',
        detail: error.retryAfterSeconds
          ? `Please wait ${error.retryAfterSeconds}s before trying again.`
          : 'Please wait a moment before trying again.',
      };
    case 503:
      return {
        title: 'Service temporarily unavailable',
        detail: 'A backend dependency is unreachable. Try again shortly.',
      };
    default:
      return {
        title: 'Server error',
        detail: 'Something went wrong on our end. Please try again.',
      };
  }
}

/**
 * The single place an API error is ever rendered — always the safe,
 * backend-provided message (never a stack trace or internal detail,
 * which the backend itself never sends in the first place — see
 * docs/api.md's Error format). 429/503 get their own distinct wording
 * rather than a generic "error occurred"; retry is always a deliberate
 * user click, never an automatic loop.
 */
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { title, detail } = describe(error);
  const requestId = error instanceof ApiError ? error.requestId : undefined;

  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-3 rounded-xl border border-high/25 bg-high-soft px-6 py-10 text-center"
    >
      <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-high/15 text-high">
        <AlertIcon className="h-5 w-5" />
      </span>
      <div>
        <p className="font-medium text-text">{title}</p>
        <p className="mt-1 text-sm text-text-secondary">{detail}</p>
        {requestId && <p className="mt-2 font-mono text-xs text-muted">Request ID: {requestId}</p>}
      </div>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}
