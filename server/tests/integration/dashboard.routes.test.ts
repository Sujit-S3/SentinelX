import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/dashboard.repository');

import request from 'supertest';
import { createApp } from '../../src/app';
import { dashboardRepository } from '../../src/repositories/dashboard.repository';
import { signAccessToken } from '../../src/services/token.service';

function tokenFor(role: 'ADMIN' | 'ANALYST' | 'VIEWER'): string {
  return signAccessToken(`${role.toLowerCase()}-user`, role).token;
}

const app = createApp();

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(dashboardRepository.countEventsInRange).mockResolvedValue(0);
  vi.mocked(dashboardRepository.countDistinctSourceIpsForTypes).mockResolvedValue(0);
  vi.mocked(dashboardRepository.countAlertsInRange).mockResolvedValue(0);
  vi.mocked(dashboardRepository.countOpenAlerts).mockResolvedValue(0);
  vi.mocked(dashboardRepository.countActiveIncidents).mockResolvedValue(0);
  vi.mocked(dashboardRepository.eventTrendBuckets).mockResolvedValue([]);
  vi.mocked(dashboardRepository.alertTrendBuckets).mockResolvedValue([]);
  vi.mocked(dashboardRepository.incidentTrendBuckets).mockResolvedValue([]);
  vi.mocked(dashboardRepository.alertSeverityDistribution).mockResolvedValue([]);
  vi.mocked(dashboardRepository.recentEventsForTimeline).mockResolvedValue([]);
  vi.mocked(dashboardRepository.recentAlertsForTimeline).mockResolvedValue([]);
  vi.mocked(dashboardRepository.recentIncidentsForTimeline).mockResolvedValue([]);
  vi.mocked(dashboardRepository.topSourcesByEventCount).mockResolvedValue([]);
  vi.mocked(dashboardRepository.failedLoginCountsForSourceIps).mockResolvedValue([]);
  vi.mocked(dashboardRepository.alertCountsForSourceIps).mockResolvedValue([]);
});

const ENDPOINTS = [
  '/api/dashboard/summary',
  '/api/dashboard/trends',
  '/api/dashboard/severity-distribution',
  '/api/dashboard/timeline',
  '/api/dashboard/top-sources',
];

describe('GET /api/dashboard/* — RBAC (all three roles read, none write)', () => {
  for (const endpoint of ENDPOINTS) {
    it(`ADMIN can read ${endpoint}`, async () => {
      const res = await request(app)
        .get(endpoint)
        .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });

    it(`ANALYST can read ${endpoint}`, async () => {
      const res = await request(app)
        .get(endpoint)
        .set('Authorization', `Bearer ${tokenFor('ANALYST')}`);
      expect(res.status).toBe(200);
    });

    it(`VIEWER can read ${endpoint}`, async () => {
      const res = await request(app)
        .get(endpoint)
        .set('Authorization', `Bearer ${tokenFor('VIEWER')}`);
      expect(res.status).toBe(200);
    });

    it(`unauthenticated request to ${endpoint} is rejected with 401`, async () => {
      const res = await request(app).get(endpoint);
      expect(res.status).toBe(401);
    });
  }

  it('no role escalation: there is no write verb on any dashboard route (read-only surface)', async () => {
    for (const endpoint of ENDPOINTS) {
      const res = await request(app)
        .post(endpoint)
        .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
      expect(res.status).toBe(404);
    }
  });
});

describe('GET /api/dashboard/summary', () => {
  it('applies an explicit date range and reflects it back in the response', async () => {
    const res = await request(app)
      .get('/api/dashboard/summary?startDate=2026-01-01T00:00:00Z&endDate=2026-01-02T00:00:00Z')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(200);
    expect(res.body.data.range).toEqual({
      startDate: '2026-01-01T00:00:00.000Z',
      endDate: '2026-01-02T00:00:00.000Z',
    });
  });

  it('rejects startDate after endDate with 400', async () => {
    const res = await request(app)
      .get('/api/dashboard/summary?startDate=2026-01-02T00:00:00Z&endDate=2026-01-01T00:00:00Z')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('rejects an invalid date format with 400', async () => {
    const res = await request(app)
      .get('/api/dashboard/summary?startDate=not-a-date')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('rejects an unknown query field with 400 (.strict())', async () => {
    const res = await request(app)
      .get('/api/dashboard/summary?foo=bar')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('rejects an excessive date range with 400', async () => {
    const res = await request(app)
      .get('/api/dashboard/summary?startDate=2020-01-01T00:00:00Z&endDate=2026-01-01T00:00:00Z')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('never leaks a passwordHash or Authorization header in the response', async () => {
    const token = tokenFor('ADMIN');
    const res = await request(app)
      .get('/api/dashboard/summary')
      .set('Authorization', `Bearer ${token}`);
    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain('passwordHash');
    expect(serialized).not.toContain(token);
  });
});

describe('GET /api/dashboard/trends', () => {
  it('rejects an invalid interval with 400', async () => {
    const res = await request(app)
      .get('/api/dashboard/trends?interval=week')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('accepts an explicit hour interval', async () => {
    const res = await request(app)
      .get('/api/dashboard/trends?interval=hour')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(200);
    expect(res.body.data.interval).toBe('hour');
  });

  it('rejects a pathological range/interval combination with 400', async () => {
    const res = await request(app)
      .get(
        '/api/dashboard/trends?startDate=2020-01-01T00:00:00Z&endDate=2020-02-01T00:00:00Z&interval=hour',
      )
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });
});

describe('GET /api/dashboard/severity-distribution', () => {
  it('returns all four severities even with no data', async () => {
    const res = await request(app)
      .get('/api/dashboard/severity-distribution')
      .set('Authorization', `Bearer ${tokenFor('VIEWER')}`);
    expect(res.status).toBe(200);
    expect(res.body.data.distribution).toEqual([
      { severity: 'LOW', count: 0 },
      { severity: 'MEDIUM', count: 0 },
      { severity: 'HIGH', count: 0 },
      { severity: 'CRITICAL', count: 0 },
    ]);
  });
});

describe('GET /api/dashboard/timeline', () => {
  it('defaults limit to 50', async () => {
    await request(app)
      .get('/api/dashboard/timeline')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(dashboardRepository.recentEventsForTimeline).toHaveBeenCalledWith(expect.anything(), 50);
  });

  it('applies an explicit limit', async () => {
    await request(app)
      .get('/api/dashboard/timeline?limit=5')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(dashboardRepository.recentEventsForTimeline).toHaveBeenCalledWith(expect.anything(), 5);
  });

  it('rejects a limit above the maximum of 100 with 400', async () => {
    const res = await request(app)
      .get('/api/dashboard/timeline?limit=101')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('rejects limit=0 with 400', async () => {
    const res = await request(app)
      .get('/api/dashboard/timeline?limit=0')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });
});

describe('GET /api/dashboard/top-sources', () => {
  it('defaults limit to 10', async () => {
    await request(app)
      .get('/api/dashboard/top-sources')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(dashboardRepository.topSourcesByEventCount).toHaveBeenCalledWith(expect.anything(), 10);
  });

  it('applies an explicit limit', async () => {
    await request(app)
      .get('/api/dashboard/top-sources?limit=25')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(dashboardRepository.topSourcesByEventCount).toHaveBeenCalledWith(expect.anything(), 25);
  });

  it('rejects a limit above the maximum of 50 with 400', async () => {
    const res = await request(app)
      .get('/api/dashboard/top-sources?limit=51')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(400);
  });

  it('a repository error is mapped to a safe error envelope, never a raw stack trace', async () => {
    vi.mocked(dashboardRepository.topSourcesByEventCount).mockRejectedValue(
      new Error('raw db failure detail'),
    );
    const res = await request(app)
      .get('/api/dashboard/top-sources')
      .set('Authorization', `Bearer ${tokenFor('ADMIN')}`);
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('raw db failure detail');
  });
});
