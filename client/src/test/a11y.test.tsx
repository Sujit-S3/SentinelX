import { render } from '@testing-library/react';
import axe from 'axe-core';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

// Mock all the pages to render their actual content
// We need QueryClientProvider to wrap pages that use React Query
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LoginPage } from '../pages/LoginPage';
import { DashboardPage } from '../pages/DashboardPage';
import { EventsPage } from '../pages/EventsPage';
import { AlertsPage } from '../pages/AlertsPage';
import { IncidentsPage } from '../pages/IncidentsPage';
import { AuditLogsPage } from '../pages/AuditLogsPage';

// Mock the AuthContext so the app thinks we are logged in
vi.mock('../lib/auth/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'test', email: 'test@example.com', role: 'ADMIN' },
    isAuthenticated: true,
    isLoading: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
    },
  },
});

function TestWrapper({ children }: { children: React.ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        {children}
      </MemoryRouter>
    </QueryClientProvider>
  );
}

// Helper to run axe-core on a container
async function runAxe(container: HTMLElement) {
  const results = await axe.run(container);
  
  if (results.violations.length > 0) {
    console.error('Axe Violations:', JSON.stringify(results.violations, null, 2));
  }
  
  return results;
}

describe('Accessibility (a11y) Audit', () => {
  it('LoginPage should have no accessibility violations', async () => {
    const { container } = render(<LoginPage />, { wrapper: TestWrapper });
    const results = await runAxe(container);
    expect(results.violations).toHaveLength(0);
  });

  it('DashboardPage should have no accessibility violations', async () => {
    const { container } = render(<DashboardPage />, { wrapper: TestWrapper });
    const results = await runAxe(container);
    expect(results.violations).toHaveLength(0);
  });

  it('EventsPage should have no accessibility violations', async () => {
    const { container } = render(<EventsPage />, { wrapper: TestWrapper });
    const results = await runAxe(container);
    expect(results.violations).toHaveLength(0);
  });

  it('AlertsPage should have no accessibility violations', async () => {
    const { container } = render(<AlertsPage />, { wrapper: TestWrapper });
    const results = await runAxe(container);
    expect(results.violations).toHaveLength(0);
  });

  it('IncidentsPage should have no accessibility violations', async () => {
    const { container } = render(<IncidentsPage />, { wrapper: TestWrapper });
    const results = await runAxe(container);
    expect(results.violations).toHaveLength(0);
  });

  it('AuditLogsPage should have no accessibility violations', async () => {
    const { container } = render(<AuditLogsPage />, { wrapper: TestWrapper });
    const results = await runAxe(container);
    expect(results.violations).toHaveLength(0);
  });
});
