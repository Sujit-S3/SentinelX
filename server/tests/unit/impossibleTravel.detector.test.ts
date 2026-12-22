import type { SecurityEvent } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/repositories/securityEvent.repository');

import { ImpossibleTravelDetector } from '../../src/detection/detectors/impossibleTravel.detector';
import type { GeoLocation, IGeoLocationProvider } from '../../src/integrations/types';
import { securityEventRepository } from '../../src/repositories/securityEvent.repository';
import type { SafeSecurityEvent } from '../../src/services/securityEvent.service';

function makeEvent(overrides: Partial<SafeSecurityEvent> = {}): SafeSecurityEvent {
  return {
    id: 'evt-current',
    type: 'LOGIN_SUCCESS',
    severity: 'LOW',
    sourceReportedSeverity: null,
    sourceIp: 'current-ip',
    userId: 'user-1',
    metadata: {},
    userAgent: null,
    geoCountry: null,
    geoCity: null,
    createdAt: new Date('2026-01-01T12:00:00Z'),
    ...overrides,
  };
}

function makePriorEvent(overrides: Partial<SecurityEvent> = {}): SecurityEvent {
  return {
    id: 'evt-prior',
    type: 'LOGIN_SUCCESS',
    severity: 'LOW',
    sourceReportedSeverity: null,
    sourceIp: 'prior-ip',
    userId: 'user-1',
    metadata: {},
    userAgent: null,
    geoCountry: null,
    geoCity: null,
    createdAt: new Date('2026-01-01T11:00:00Z'),
    ...overrides,
  };
}

const NEW_YORK: GeoLocation = {
  latitude: 40.7128,
  longitude: -74.006,
  country: 'US',
  city: 'New York',
};
const TOKYO: GeoLocation = { latitude: 35.6762, longitude: 139.6503, country: 'JP', city: 'Tokyo' };

function fakeGeoProvider(locations: Record<string, GeoLocation | null>): IGeoLocationProvider {
  return {
    providerName: 'fake-geo',
    locate: async (ip: string) => locations[ip] ?? null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ImpossibleTravelDetector', () => {
  it('returns not_applicable when the event has no userId', async () => {
    const detector = new ImpossibleTravelDetector(fakeGeoProvider({}));
    const outcome = await detector.evaluate({ event: makeEvent({ userId: null }) });
    expect(outcome.status).toBe('not_applicable');
  });

  it('returns insufficient_data when there is no prior successful login', async () => {
    vi.mocked(securityEventRepository.findMostRecentByTypeAndUser).mockResolvedValue(null);
    const detector = new ImpossibleTravelDetector(fakeGeoProvider({}));
    const outcome = await detector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('insufficient_data');
  });

  it('returns no_finding when the previous login was from the same IP', async () => {
    vi.mocked(securityEventRepository.findMostRecentByTypeAndUser).mockResolvedValue(
      makePriorEvent({ sourceIp: 'same-ip' }),
    );
    const detector = new ImpossibleTravelDetector(fakeGeoProvider({}));
    const outcome = await detector.evaluate({ event: makeEvent({ sourceIp: 'same-ip' }) });
    expect(outcome.status).toBe('no_finding');
  });

  it('returns insufficient_data when geolocation cannot be resolved for either IP', async () => {
    vi.mocked(securityEventRepository.findMostRecentByTypeAndUser).mockResolvedValue(
      makePriorEvent(),
    );
    const detector = new ImpossibleTravelDetector(fakeGeoProvider({})); // resolves everything to null
    const outcome = await detector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('insufficient_data');
  });

  it('returns provider_unavailable when the geo provider throws', async () => {
    vi.mocked(securityEventRepository.findMostRecentByTypeAndUser).mockResolvedValue(
      makePriorEvent(),
    );
    const throwingProvider: IGeoLocationProvider = {
      providerName: 'throwing',
      locate: async () => {
        throw new Error('network down');
      },
    };
    const detector = new ImpossibleTravelDetector(throwingProvider);
    const outcome = await detector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('provider_unavailable');
  });

  it('returns no_finding for a plausible-speed transition', async () => {
    vi.mocked(securityEventRepository.findMostRecentByTypeAndUser).mockResolvedValue(
      makePriorEvent(),
    );
    const detector = new ImpossibleTravelDetector(
      fakeGeoProvider({
        'prior-ip': { latitude: 40.7128, longitude: -74.006, country: 'US', city: 'New York' },
        'current-ip': { latitude: 40.73, longitude: -74.02, country: 'US', city: 'New York' },
      }),
    );
    const outcome = await detector.evaluate({ event: makeEvent() });
    expect(outcome.status).toBe('no_finding');
  });

  it('fires for an implausible-speed transition (New York to Tokyo in 1 hour)', async () => {
    vi.mocked(securityEventRepository.findMostRecentByTypeAndUser).mockResolvedValue(
      makePriorEvent({ sourceIp: 'ny-ip' }),
    );
    const detector = new ImpossibleTravelDetector(
      fakeGeoProvider({ 'ny-ip': NEW_YORK, 'tokyo-ip': TOKYO }),
    );
    const outcome = await detector.evaluate({ event: makeEvent({ sourceIp: 'tokyo-ip' }) });
    expect(outcome.status).toBe('finding');
    if (outcome.status === 'finding') {
      expect(outcome.finding.evidence.requiredSpeedKmh as number).toBeGreaterThan(1000);
      expect(outcome.finding.triggeringEventIds).toEqual(['evt-prior', 'evt-current']);
    }
  });

  it('handles a near-zero elapsed time safely (finite speed, still flags as impossible)', async () => {
    const sameInstant = new Date('2026-01-01T12:00:00.000Z');
    vi.mocked(securityEventRepository.findMostRecentByTypeAndUser).mockResolvedValue(
      makePriorEvent({ sourceIp: 'ny-ip', createdAt: sameInstant }),
    );
    const detector = new ImpossibleTravelDetector(
      fakeGeoProvider({ 'ny-ip': NEW_YORK, 'tokyo-ip': TOKYO }),
    );
    const outcome = await detector.evaluate({
      event: makeEvent({ sourceIp: 'tokyo-ip', createdAt: sameInstant }),
    });
    expect(outcome.status).toBe('finding');
    if (outcome.status === 'finding') {
      expect(Number.isFinite(outcome.finding.evidence.requiredSpeedKmh as number)).toBe(true);
    }
  });
});
