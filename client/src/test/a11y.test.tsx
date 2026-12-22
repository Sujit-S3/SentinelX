import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import axe from 'axe-core';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../lib/theme/ThemeProvider';
import { AlertsPage } from '../pages/AlertsPage';
import { AuditLogsPage } from '../pages/AuditLogsPage';
import { DashboardPage } from '../pages/DashboardPage';
import { EventsPage } from '../pages/EventsPage';
import { IncidentsPage } from '../pages/IncidentsPage';
import { LoginPage } from '../pages/LoginPage';
import { RegisterPage } from '../pages/RegisterPage';
import { SettingsPage } from '../pages/SettingsPage';
import { SupportPage } from '../pages/SupportPage';
import { UsersPage } from '../pages/UsersPage';

vi.mock('../lib/auth/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'test', name: 'Test Admin', email: 'test@example.com', role: 'ADMIN' },
    isAuthenticated: true,
    isLoading: false,
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
  }),
}));

function makeWrapper(theme: 'light' | 'dark') {
  window.localStorage.setItem('sentinelx-theme', theme);
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  return function TestWrapper({ children }: { children: React.ReactNode }) {
    return (
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>{children}</MemoryRouter>
        </QueryClientProvider>
      </ThemeProvider>
    );
  };
}

async function runAxe(container: HTMLElement) {
  const results = await axe.run(container);
  if (results.violations.length > 0) {
    console.error('Axe Violations:', JSON.stringify(results.violations, null, 2));
  }
  return results;
}

const PAGES = [
  { name: 'LoginPage', element: <LoginPage /> },
  { name: 'RegisterPage', element: <RegisterPage /> },
  { name: 'DashboardPage', element: <DashboardPage /> },
  { name: 'EventsPage', element: <EventsPage /> },
  { name: 'AlertsPage', element: <AlertsPage /> },
  { name: 'IncidentsPage', element: <IncidentsPage /> },
  { name: 'AuditLogsPage', element: <AuditLogsPage /> },
  { name: 'UsersPage', element: <UsersPage /> },
  { name: 'SettingsPage', element: <SettingsPage /> },
  { name: 'SupportPage', element: <SupportPage /> },
] as const;

describe('Accessibility (a11y) Audit', () => {
  for (const theme of ['light', 'dark'] as const) {
    describe(`${theme} theme`, () => {
      for (const page of PAGES) {
        it(`${page.name} should have no accessibility violations`, async () => {
          const { container } = render(page.element, { wrapper: makeWrapper(theme) });
          const results = await runAxe(container);
          expect(results.violations).toHaveLength(0);
        });
      }
    });
  }
});
