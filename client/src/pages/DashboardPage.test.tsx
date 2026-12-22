import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardPage } from './DashboardPage';
import { ThemeProvider } from '../lib/theme/ThemeProvider';
import type {
  DashboardSeverityDistribution,
  DashboardSummary,
  DashboardTimeline,
  DashboardTopSources,
  DashboardTrends,
} from '../types/api';

vi.mock('../lib/api/endpoints/dashboard');
const dashboardApi = await import('../lib/api/endpoints/dashboard');

const RANGE = { startDate: '2026-01-01T00:00:00.000Z', endDate: '2026-01-02T00:00:00.000Z' };

const ZERO_SUMMARY: DashboardSummary = {
  range: RANGE,
  totalEvents: 0,
  criticalAlerts: 0,
  activeIncidents: 0,
  failedLogins: 0,
  suspiciousIps: 0,
  openAlerts: 0,
  resolvedAlerts: 0,
};
const EMPTY_TRENDS: DashboardTrends = { range: RANGE, interval: 'hour', points: [] };
const EMPTY_SEVERITY: DashboardSeverityDistribution = {
  range: RANGE,
  distribution: [
    { severity: 'LOW', count: 0 },
    { severity: 'MEDIUM', count: 0 },
    { severity: 'HIGH', count: 0 },
    { severity: 'CRITICAL', count: 0 },
  ],
};
const EMPTY_TIMELINE: DashboardTimeline = { range: RANGE, entries: [] };
const EMPTY_TOP_SOURCES: DashboardTopSources = { range: RANGE, sources: [] };

function renderDashboard() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false, refetchOnMount: true },
    },
  });
  return render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <DashboardPage />
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

describe('DashboardPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders real summary numbers from the API — never fabricated data', async () => {
    vi.mocked(dashboardApi.getDashboardSummary).mockResolvedValue({
      ...ZERO_SUMMARY,
      totalEvents: 4821,
      criticalAlerts: 3,
    });
    vi.mocked(dashboardApi.getDashboardTrends).mockResolvedValue(EMPTY_TRENDS);
    vi.mocked(dashboardApi.getDashboardSeverityDistribution).mockResolvedValue(EMPTY_SEVERITY);
    vi.mocked(dashboardApi.getDashboardTimeline).mockResolvedValue(EMPTY_TIMELINE);
    vi.mocked(dashboardApi.getDashboardTopSources).mockResolvedValue(EMPTY_TOP_SOURCES);

    renderDashboard();

    expect(await screen.findByText('4,821')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(dashboardApi.getDashboardSummary).toHaveBeenCalledWith(
      expect.objectContaining({ startDate: expect.any(String), endDate: expect.any(String) }),
    );
  });

  it('shows an explicit empty-state message for each chart when the range has no data — not a blank chart', async () => {
    vi.mocked(dashboardApi.getDashboardSummary).mockResolvedValue(ZERO_SUMMARY);
    vi.mocked(dashboardApi.getDashboardTrends).mockResolvedValue(EMPTY_TRENDS);
    vi.mocked(dashboardApi.getDashboardSeverityDistribution).mockResolvedValue(EMPTY_SEVERITY);
    vi.mocked(dashboardApi.getDashboardTimeline).mockResolvedValue(EMPTY_TIMELINE);
    vi.mocked(dashboardApi.getDashboardTopSources).mockResolvedValue(EMPTY_TOP_SOURCES);

    renderDashboard();

    expect(
      await screen.findByText('No security events detected in the selected time range.'),
    ).toBeInTheDocument();
    expect(screen.getByText('No alerts in the selected time range.')).toBeInTheDocument();
    expect(
      screen.getByText('All clear — no recent activity in the selected time range.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('No source IP activity in the selected time range.'),
    ).toBeInTheDocument();
  });

  it('surfaces an API failure as an error state with a retry action, not a blank section', async () => {
    const { ApiError } = await import('../lib/api/errors');
    vi.mocked(dashboardApi.getDashboardSummary).mockRejectedValue(
      new ApiError('Unexpected server error.', { status: 500, code: 'INTERNAL_SERVER_ERROR' }),
    );
    vi.mocked(dashboardApi.getDashboardTrends).mockResolvedValue(EMPTY_TRENDS);
    vi.mocked(dashboardApi.getDashboardSeverityDistribution).mockResolvedValue(EMPTY_SEVERITY);
    vi.mocked(dashboardApi.getDashboardTimeline).mockResolvedValue(EMPTY_TIMELINE);
    vi.mocked(dashboardApi.getDashboardTopSources).mockResolvedValue(EMPTY_TOP_SOURCES);

    renderDashboard();

    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('requests all five endpoints for the default 24h preset on mount', async () => {
    vi.mocked(dashboardApi.getDashboardSummary).mockResolvedValue(ZERO_SUMMARY);
    vi.mocked(dashboardApi.getDashboardTrends).mockResolvedValue(EMPTY_TRENDS);
    vi.mocked(dashboardApi.getDashboardSeverityDistribution).mockResolvedValue(EMPTY_SEVERITY);
    vi.mocked(dashboardApi.getDashboardTimeline).mockResolvedValue(EMPTY_TIMELINE);
    vi.mocked(dashboardApi.getDashboardTopSources).mockResolvedValue(EMPTY_TOP_SOURCES);

    renderDashboard();

    await waitFor(() => {
      expect(dashboardApi.getDashboardSummary).toHaveBeenCalledTimes(1);
      expect(dashboardApi.getDashboardTrends).toHaveBeenCalledTimes(1);
      expect(dashboardApi.getDashboardSeverityDistribution).toHaveBeenCalledTimes(1);
      expect(dashboardApi.getDashboardTimeline).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 15 }),
      );
      expect(dashboardApi.getDashboardTopSources).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 10 }),
      );
    });
  });
});
