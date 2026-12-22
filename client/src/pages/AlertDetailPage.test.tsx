import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AlertDetailPage } from './AlertDetailPage';
import type { AlertDetail, Role } from '../types/api';

vi.mock('../lib/api/endpoints/alerts');
const alertsApi = await import('../lib/api/endpoints/alerts');

const mockUseAuth = vi.fn();
vi.mock('../lib/auth/useAuth', () => ({ useAuth: () => mockUseAuth() }));

// ADMIN-only audit panel: stubbed so ADMIN-role tests below don't fire a
// real, unmocked network request against the audit-logs endpoint.
vi.mock('../features/audit/hooks', () => ({
  useAuditLogs: () => ({
    isLoading: false,
    isError: false,
    error: null,
    data: { logs: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } },
  }),
}));

const OPEN_ALERT: AlertDetail = {
  id: 'alert-1',
  title: 'Brute-force login attempts detected',
  description: 'x',
  severity: 'HIGH',
  status: 'OPEN',
  ruleId: 'BRUTE_FORCE_LOGIN',
  sourceIp: '203.0.113.7',
  assignedTo: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  resolvedAt: null,
  metadata: {},
  events: [],
  incident: null,
};

function renderAlertDetail(role: Role) {
  mockUseAuth.mockReturnValue({ user: { id: 'me', role } });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/alerts/alert-1']}>
        <Routes>
          <Route path="/alerts/:id" element={<AlertDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('AlertDetailPage — action visibility follows role and the backend state machine', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(alertsApi.getAlertById).mockResolvedValue(OPEN_ALERT);
  });

  it('ADMIN sees the legal transition buttons, assignment, and promotion for an OPEN alert', async () => {
    renderAlertDetail('ADMIN');
    await waitFor(() =>
      expect(screen.getByText('Brute-force login attempts detected')).toBeInTheDocument(),
    );

    // OPEN's legal transitions are ACKNOWLEDGED, RESOLVED, FALSE_POSITIVE.
    expect(screen.getByRole('button', { name: /mark acknowledged/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /mark resolved/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /mark false positive/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Assign to me' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Promote to incident' })).toBeInTheDocument();
  });

  it('ANALYST sees the same management actions as ADMIN (alerts have no admin-only transition)', async () => {
    renderAlertDetail('ANALYST');
    await waitFor(() =>
      expect(screen.getByText('Brute-force login attempts detected')).toBeInTheDocument(),
    );

    expect(screen.getByRole('button', { name: /mark acknowledged/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Promote to incident' })).toBeInTheDocument();
  });

  it('VIEWER sees none of the management actions — strictly read-only', async () => {
    renderAlertDetail('VIEWER');
    await waitFor(() =>
      expect(screen.getByText('Brute-force login attempts detected')).toBeInTheDocument(),
    );

    expect(screen.queryByRole('button', { name: /mark acknowledged/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assign to me' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Promote to incident' })).not.toBeInTheDocument();
  });

  it('never offers "promote to incident" once resolved — only a link to the linked incident is possible, and it is absent with none linked', async () => {
    vi.mocked(alertsApi.getAlertById).mockResolvedValue({
      ...OPEN_ALERT,
      status: 'RESOLVED',
      resolvedAt: '2026-01-02T00:00:00.000Z',
    });
    renderAlertDetail('ADMIN');
    await waitFor(() =>
      expect(screen.getByText('Brute-force login attempts detected')).toBeInTheDocument(),
    );

    // RESOLVED is terminal: legalAlertTransitions('RESOLVED') is empty.
    expect(screen.queryByRole('button', { name: /mark/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Promote to incident' })).not.toBeInTheDocument();
  });
});
