import { describe, expect, it } from 'vitest';
import {
  AppError,
  AuthenticationError,
  AuthorizationError,
  ConflictError,
  ConfigurationError,
  DatabaseError,
  ExternalServiceError,
  InvalidStateTransitionError,
  NotFoundError,
  RateLimitError,
  ValidationError,
} from '../../src/utils/errors';

describe('AppError subclasses', () => {
  it.each([
    [ValidationError, 'VALIDATION_ERROR', 400],
    [AuthenticationError, 'AUTHENTICATION_ERROR', 401],
    [AuthorizationError, 'AUTHORIZATION_ERROR', 403],
    [NotFoundError, 'NOT_FOUND', 404],
    [ConflictError, 'CONFLICT', 409],
    [InvalidStateTransitionError, 'INVALID_STATE_TRANSITION', 409],
    [RateLimitError, 'RATE_LIMIT_EXCEEDED', 429],
    [DatabaseError, 'DATABASE_ERROR', 500],
    [ExternalServiceError, 'EXTERNAL_SERVICE_ERROR', 502],
    [ConfigurationError, 'CONFIGURATION_ERROR', 500],
  ] as const)('%s has code %s and statusCode %i', (ErrorClass, code, statusCode) => {
    const err = new ErrorClass('safe client message');
    expect(err).toBeInstanceOf(AppError);
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe(code);
    expect(err.statusCode).toBe(statusCode);
    expect(err.message).toBe('safe client message');
    expect(err.name).toBe(ErrorClass.name);
  });

  it('carries context and cause for logging without putting them in message', () => {
    const cause = new Error('internal detail: connection string leaked here');
    const err = new NotFoundError('Alert not found', {
      cause,
      context: { alertId: 'abc-123' },
    });
    expect(err.message).toBe('Alert not found');
    expect(err.message).not.toContain('connection string');
    expect(err.cause).toBe(cause);
    expect(err.context).toEqual({ alertId: 'abc-123' });
  });

  it('captures a stack trace', () => {
    const err = new ValidationError('bad input');
    expect(err.stack).toBeDefined();
    expect(err.stack).toContain('ValidationError');
  });
});
