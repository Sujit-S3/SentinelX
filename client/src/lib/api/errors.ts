import type { AxiosError } from 'axios';
import type { ApiErrorBody } from '../../types/api';

/**
 * The one shape an API failure is ever surfaced to the UI in — never a
 * raw AxiosError, never a stack trace. `status` is undefined only for a
 * genuine network failure (server unreachable), which the UI should
 * treat differently from a real HTTP error status.
 */
export class ApiError extends Error {
  readonly status: number | undefined;
  readonly code: string;
  readonly requestId: string | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    message: string,
    opts: { status?: number; code: string; requestId?: string; retryAfterSeconds?: number },
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = opts.status;
    this.code = opts.code;
    this.requestId = opts.requestId;
    this.retryAfterSeconds = opts.retryAfterSeconds;
  }

  get isNetworkError(): boolean {
    return this.status === undefined;
  }
}

function parseRetryAfter(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  return Number.isFinite(seconds) ? seconds : undefined;
}

/** Converts any axios failure into the one ApiError shape the rest of the
 *  app deals with. Reads the backend's own safe error envelope when one
 *  is present (see docs/api.md's Error format) — never a raw response
 *  body, never anything from error.stack. */
export function normalizeError(error: AxiosError): ApiError {
  if (!error.response) {
    return new ApiError('Unable to reach the server. Check your connection and try again.', {
      code: 'NETWORK_ERROR',
    });
  }

  const status = error.response.status;
  const retryAfterSeconds = parseRetryAfter(
    error.response.headers?.['retry-after'] as string | undefined,
  );
  const body = error.response.data as Partial<ApiErrorBody> | undefined;

  if (body && body.success === false && body.error) {
    return new ApiError(body.error.message, {
      status,
      code: body.error.code,
      requestId: body.error.requestId,
      retryAfterSeconds,
    });
  }

  return new ApiError('An unexpected error occurred.', {
    status,
    code: 'UNKNOWN_ERROR',
    retryAfterSeconds,
  });
}
