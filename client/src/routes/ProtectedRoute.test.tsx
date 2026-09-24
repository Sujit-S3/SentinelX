import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ProtectedRoute, PublicOnlyRoute } from './ProtectedRoute';

const mockUseAuth = vi.fn();
vi.mock('../lib/auth/useAuth', () => ({ useAuth: () => mockUseAuth() }));

function renderWithAuth(status: 'loading' | 'authenticated' | 'unauthenticated') {
  mockUseAuth.mockReturnValue({ status, user: null });
  return render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <Routes>
        <Route element={<ProtectedRoute />}>
          <Route path="/dashboard" element={<p>Dashboard content</p>} />
        </Route>
        <Route path="/login" element={<p>Login page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('ProtectedRoute', () => {
  it('shows a loading indicator during session restoration, without redirecting', () => {
    renderWithAuth('loading');
    expect(screen.getByText(/checking your session/i)).toBeInTheDocument();
    expect(screen.queryByText('Dashboard content')).not.toBeInTheDocument();
    expect(screen.queryByText('Login page')).not.toBeInTheDocument();
  });

  it('redirects to /login when unauthenticated', () => {
    renderWithAuth('unauthenticated');
    expect(screen.getByText('Login page')).toBeInTheDocument();
    expect(screen.queryByText('Dashboard content')).not.toBeInTheDocument();
  });

  it('renders the protected content when authenticated', () => {
    renderWithAuth('authenticated');
    expect(screen.getByText('Dashboard content')).toBeInTheDocument();
  });
});

describe('PublicOnlyRoute', () => {
  function renderPublicOnly(status: 'loading' | 'authenticated' | 'unauthenticated') {
    mockUseAuth.mockReturnValue({ status, user: null });
    return render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route element={<PublicOnlyRoute />}>
            <Route path="/login" element={<p>Login form</p>} />
          </Route>
          <Route path="/dashboard" element={<p>Dashboard content</p>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('redirects an already-authenticated user away from a public-only page', () => {
    renderPublicOnly('authenticated');
    expect(screen.getByText('Dashboard content')).toBeInTheDocument();
    expect(screen.queryByText('Login form')).not.toBeInTheDocument();
  });

  it('renders the login page for an unauthenticated visitor', () => {
    renderPublicOnly('unauthenticated');
    expect(screen.getByText('Login form')).toBeInTheDocument();
  });
});
