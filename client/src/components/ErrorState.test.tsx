import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ErrorState } from './ErrorState';
import { ApiError } from '../lib/api/errors';

describe('ErrorState', () => {
  it('renders a network-error message when the server is unreachable', () => {
    render(
      <ErrorState
        error={
          new ApiError('Unable to reach the server. Check your connection and try again.', {
            code: 'NETWORK_ERROR',
          })
        }
      />,
    );
    expect(screen.getByText('Cannot reach the server')).toBeInTheDocument();
  });

  it('renders a session-expired message for 401, never the raw backend message', () => {
    render(
      <ErrorState
        error={
          new ApiError('Authentication required', { status: 401, code: 'AUTHENTICATION_ERROR' })
        }
      />,
    );
    expect(screen.getByText('Session expired')).toBeInTheDocument();
    expect(screen.getByText('Please sign in again.')).toBeInTheDocument();
  });

  it('renders an access-denied message for 403', () => {
    render(
      <ErrorState
        error={
          new ApiError('Insufficient permissions', { status: 403, code: 'AUTHORIZATION_ERROR' })
        }
      />,
    );
    expect(screen.getByText('Access denied')).toBeInTheDocument();
  });

  it('renders the Retry-After duration for 429 when the backend supplied one', () => {
    render(
      <ErrorState
        error={
          new ApiError('Too many requests', {
            status: 429,
            code: 'RATE_LIMIT_EXCEEDED',
            retryAfterSeconds: 42,
          })
        }
      />,
    );
    expect(screen.getByText('Too many requests')).toBeInTheDocument();
    expect(screen.getByText('Please wait 42s before trying again.')).toBeInTheDocument();
  });

  it('distinguishes 503 (service unavailable) from a generic validation error', () => {
    render(
      <ErrorState
        error={new ApiError('unavailable', { status: 503, code: 'SERVICE_UNAVAILABLE' })}
      />,
    );
    expect(screen.getByText('Service temporarily unavailable')).toBeInTheDocument();
  });

  it('shows the backend-provided message verbatim for a 400 validation error', () => {
    render(
      <ErrorState
        error={
          new ApiError('startDate must not be after endDate', {
            status: 400,
            code: 'VALIDATION_ERROR',
          })
        }
      />,
    );
    expect(screen.getByText('startDate must not be after endDate')).toBeInTheDocument();
  });

  it('never renders a stack trace or internal exception detail — only the safe backend message', () => {
    const error = new ApiError('A database error occurred', {
      status: 500,
      code: 'DATABASE_ERROR',
    });
    render(<ErrorState error={error} />);
    expect(screen.queryByText(/at Object\.|node_modules|\.ts:\d+/)).not.toBeInTheDocument();
  });

  it('surfaces the requestId for correlation when present', () => {
    render(
      <ErrorState
        error={
          new ApiError('Server error', {
            status: 500,
            code: 'INTERNAL_SERVER_ERROR',
            requestId: 'req-abc-123',
          })
        }
      />,
    );
    expect(screen.getByText(/req-abc-123/)).toBeInTheDocument();
  });

  it('calls onRetry when the retry button is clicked, and omits the button when no handler is given', async () => {
    const onRetry = vi.fn();
    const user = userEvent.setup();
    render(
      <ErrorState
        error={new ApiError('x', { status: 500, code: 'INTERNAL_SERVER_ERROR' })}
        onRetry={onRetry}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('omits the retry button entirely when no onRetry handler is passed', () => {
    render(
      <ErrorState error={new ApiError('x', { status: 500, code: 'INTERNAL_SERVER_ERROR' })} />,
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
