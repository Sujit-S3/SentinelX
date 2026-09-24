/**
 * Typed application errors. `message` is always the safe, client-facing
 * text — never put secrets, stack details, or internal identifiers in it.
 * Use `context` for anything that should reach the logs but never the
 * HTTP response body.
 */
export interface AppErrorOptions {
  cause?: unknown;
  context?: Record<string, unknown>;
}

export abstract class AppError extends Error {
  abstract readonly code: string;
  abstract readonly statusCode: number;
  readonly context?: Record<string, unknown>;

  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = this.constructor.name;
    this.context = options.context;
    Error.captureStackTrace(this, this.constructor);
  }
}

export class ValidationError extends AppError {
  readonly code = 'VALIDATION_ERROR';
  readonly statusCode = 400;
}

export class AuthenticationError extends AppError {
  readonly code = 'AUTHENTICATION_ERROR';
  readonly statusCode = 401;
}

export class AuthorizationError extends AppError {
  readonly code = 'AUTHORIZATION_ERROR';
  readonly statusCode = 403;
}

export class NotFoundError extends AppError {
  readonly code = 'NOT_FOUND';
  readonly statusCode = 404;
}

export class ConflictError extends AppError {
  readonly code = 'CONFLICT';
  readonly statusCode = 409;
}

/**
 * A requested state change is illegal from the resource's current state
 * (e.g. Alert RESOLVED -> ACKNOWLEDGED) — distinct from a generic
 * `ConflictError` so callers (and API consumers reading `error.code`) can
 * tell "this specific transition isn't allowed" apart from other 409s like
 * a duplicate unique-key insert. Still 409: the request is well-formed,
 * but conflicts with the resource's current state.
 */
export class InvalidStateTransitionError extends AppError {
  readonly code = 'INVALID_STATE_TRANSITION';
  readonly statusCode = 409;
}

export class RateLimitError extends AppError {
  readonly code = 'RATE_LIMIT_EXCEEDED';
  readonly statusCode = 429;
}

export class DatabaseError extends AppError {
  readonly code = 'DATABASE_ERROR';
  readonly statusCode = 500;
}

export class ExternalServiceError extends AppError {
  readonly code = 'EXTERNAL_SERVICE_ERROR';
  readonly statusCode = 502;
}

export class ConfigurationError extends AppError {
  readonly code = 'CONFIGURATION_ERROR';
  readonly statusCode = 500;
}
