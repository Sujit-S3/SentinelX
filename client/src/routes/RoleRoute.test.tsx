import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { RoleRoute } from './RoleRoute';
import type { Role } from '../types/api';

const mockUseAuth = vi.fn();
vi.mock('../lib/auth/useAuth', () => ({ useAuth: () => mockUseAuth() }));

function renderAsRole(role: Role | null) {
  mockUseAuth.mockReturnValue({ user: role ? { id: 'u1', role } : null });
  return render(
    <MemoryRouter initialEntries={['/users']}>
      <Routes>
        <Route element={<RoleRoute allow={['ADMIN']} />}>
          <Route path="/users" element={<p>Users page</p>} />
        </Route>
        <Route path="/unauthorized" element={<p>Unauthorized page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('RoleRoute — ADMIN-only page', () => {
  it('renders the page for ADMIN', () => {
    renderAsRole('ADMIN');
    expect(screen.getByText('Users page')).toBeInTheDocument();
  });

  it('redirects ANALYST to /unauthorized', () => {
    renderAsRole('ANALYST');
    expect(screen.getByText('Unauthorized page')).toBeInTheDocument();
    expect(screen.queryByText('Users page')).not.toBeInTheDocument();
  });

  it('redirects VIEWER to /unauthorized', () => {
    renderAsRole('VIEWER');
    expect(screen.getByText('Unauthorized page')).toBeInTheDocument();
  });

  it('redirects when there is no user at all', () => {
    renderAsRole(null);
    expect(screen.getByText('Unauthorized page')).toBeInTheDocument();
  });
});
