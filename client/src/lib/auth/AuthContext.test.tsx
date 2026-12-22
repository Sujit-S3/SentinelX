import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from './AuthContext';
import { getAccessToken } from './tokenStore';
import { useAuth } from './useAuth';

vi.mock('../api/endpoints/auth');
const authApi = await import('../api/endpoints/auth');

function TestConsumer() {
  const { status, user, login, logout } = useAuth();
  return (
    <div>
      <p data-testid="status">{status}</p>
      <p data-testid="user">{user ? `${user.name} (${user.role})` : 'none'}</p>
      <button
        onClick={() => {
          // Every real caller (LoginPage) catches this — replicate that
          // here so a rejected login surfaces as test-visible state, not
          // an unhandled rejection the test runner flags separately.
          login({ email: 'analyst@example.com', password: 'password123456' }).catch(
            () => undefined,
          );
        }}
      >
        Log in
      </button>
      <button onClick={() => void logout()}>Log out</button>
    </div>
  );
}

const SAFE_USER = {
  id: 'user-1',
  email: 'analyst@example.com',
  name: 'Ada Analyst',
  role: 'ANALYST' as const,
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  lastLoginAt: null,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('AuthProvider — session restoration', () => {
  it('restores an authenticated session when the refresh cookie is valid', async () => {
    vi.mocked(authApi.refresh).mockResolvedValue({ accessToken: 'restored-token' });
    vi.mocked(authApi.getCurrentUser).mockResolvedValue(SAFE_USER);

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>,
    );

    expect(screen.getByTestId('status').textContent).toBe('loading');

    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('authenticated'));
    expect(screen.getByTestId('user').textContent).toBe('Ada Analyst (ANALYST)');
    expect(getAccessToken()).toBe('restored-token');
  });

  it('lands on unauthenticated, not stuck loading or errored, when there is no valid session', async () => {
    vi.mocked(authApi.refresh).mockRejectedValue(new Error('no refresh cookie'));

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('unauthenticated'));
    expect(screen.getByTestId('user').textContent).toBe('none');
    expect(getAccessToken()).toBeNull();
  });
});

describe('AuthProvider — login', () => {
  beforeEach(() => {
    vi.mocked(authApi.refresh).mockRejectedValue(new Error('no session'));
  });

  it('on success, sets the access token, the user, and marks status authenticated', async () => {
    vi.mocked(authApi.login).mockResolvedValue({ accessToken: 'new-token', user: SAFE_USER });
    const user = userEvent.setup();

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('unauthenticated'));

    await user.click(screen.getByText('Log in'));

    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('authenticated'));
    expect(screen.getByTestId('user').textContent).toBe('Ada Analyst (ANALYST)');
    expect(getAccessToken()).toBe('new-token');
    expect(authApi.login).toHaveBeenCalledWith({
      email: 'analyst@example.com',
      password: 'password123456',
    });
  });

  it('on failure, leaves the session unauthenticated and never sets an access token', async () => {
    const { ApiError } = await import('../api/errors');
    vi.mocked(authApi.login).mockRejectedValue(
      new ApiError('Invalid email or password', { status: 401, code: 'AUTHENTICATION_ERROR' }),
    );
    const user = userEvent.setup();

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('unauthenticated'));

    await user.click(screen.getByText('Log in'));

    // The click handler swallows the rejection itself (it's the page's job
    // to catch and display it — see LoginPage) — what matters here is that
    // a failed login never flips the session into an authenticated state.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.getByTestId('status').textContent).toBe('unauthenticated');
    expect(screen.getByTestId('user').textContent).toBe('none');
    expect(getAccessToken()).toBeNull();
  });
});

describe('AuthProvider — logout', () => {
  it('clears the session even when the backend call fails (best-effort)', async () => {
    const { ApiError } = await import('../api/errors');
    vi.mocked(authApi.refresh).mockResolvedValue({ accessToken: 'restored-token' });
    vi.mocked(authApi.getCurrentUser).mockResolvedValue(SAFE_USER);
    vi.mocked(authApi.logout).mockRejectedValue(
      new ApiError('Network error', { code: 'NETWORK_ERROR' }),
    );
    const user = userEvent.setup();

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('authenticated'));

    await user.click(screen.getByText('Log out'));

    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('unauthenticated'));
    expect(getAccessToken()).toBeNull();
  });
});
