import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from './AppShell';
import type { Role } from '../types/api';

const mockUseAuth = vi.fn();
vi.mock('../lib/auth/useAuth', () => ({ useAuth: () => mockUseAuth() }));

const mockUseTheme = vi.fn();
vi.mock('../lib/theme/useTheme', () => ({ useTheme: () => mockUseTheme() }));

function renderShellAsRole(role: Role) {
  mockUseAuth.mockReturnValue({
    user: {
      id: 'u1',
      name: 'Test User',
      role,
      email: 'test@example.com',
      isActive: true,
      createdAt: '',
      lastLoginAt: null,
    },
    logout: vi.fn(),
  });
  return render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/dashboard" element={<p>Dashboard content</p>} />
          <Route path="/alerts" element={<p>Alerts content</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe('AppShell navigation — role-aware visibility', () => {
  beforeEach(() => {
    mockUseTheme.mockReturnValue({ theme: 'dark', toggleTheme: vi.fn(), setTheme: vi.fn() });
  });

  it('shows every nav item, including Users and Audit Logs, for ADMIN', () => {
    renderShellAsRole('ADMIN');
    expect(screen.getByRole('link', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Security Events' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Alerts' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Incidents' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Audit Logs' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Users' })).toBeInTheDocument();
  });

  it('always shows Settings and Support regardless of role', () => {
    renderShellAsRole('VIEWER');
    expect(screen.getByRole('link', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Support' })).toBeInTheDocument();
  });

  it('hides Users and Audit Logs for ANALYST, keeping the rest', () => {
    renderShellAsRole('ANALYST');
    expect(screen.getByRole('link', { name: 'Alerts' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Incidents' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Audit Logs' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Users' })).not.toBeInTheDocument();
  });

  it('hides Users and Audit Logs for VIEWER too', () => {
    renderShellAsRole('VIEWER');
    expect(screen.queryByRole('link', { name: 'Audit Logs' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Users' })).not.toBeInTheDocument();
  });

  it('displays the current user name and role in the sidebar', () => {
    renderShellAsRole('ANALYST');
    expect(screen.getByText('Test User')).toBeInTheDocument();
    expect(screen.getByText('ANALYST')).toBeInTheDocument();
  });

  it('renders the routed page content inside the shell', () => {
    renderShellAsRole('ADMIN');
    expect(screen.getByText('Dashboard content')).toBeInTheDocument();
  });

  it('collapsing the sidebar keeps every nav item reachable by its accessible name', async () => {
    const user = userEvent.setup();
    renderShellAsRole('ADMIN');

    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }));

    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Security Events' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Dashboard' })).toBeInTheDocument();
  });

  it('opens the mobile navigation drawer and closes it after navigating', async () => {
    const user = userEvent.setup();
    renderShellAsRole('ADMIN');

    await user.click(screen.getByRole('button', { name: 'Open navigation' }));
    const drawer = await screen.findByRole('dialog', { name: 'Navigation' });

    await user.click(within(drawer).getByRole('link', { name: 'Alerts' }));
    expect(await screen.findByText('Alerts content')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Navigation' })).not.toBeInTheDocument(),
    );
  });

  it('opens the command palette from the search trigger', async () => {
    const user = userEvent.setup();
    renderShellAsRole('ADMIN');

    await user.click(screen.getByText('Search events, alerts, incidents…'));
    expect(await screen.findByPlaceholderText('Search actions and pages…')).toBeInTheDocument();
  });
});
