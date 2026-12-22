import { deterministicHash, isPrivateOrReservedIp } from './ipUtils';
import type { GeoLocation, IGeoLocationProvider } from './types';

interface CityAnchor {
  country: string;
  city: string;
  latitude: number;
  longitude: number;
}

const NEW_YORK: CityAnchor = {
  country: 'US',
  city: 'New York',
  latitude: 40.7128,
  longitude: -74.006,
};
const LONDON: CityAnchor = { country: 'GB', city: 'London', latitude: 51.5074, longitude: -0.1278 };
const TOKYO: CityAnchor = { country: 'JP', city: 'Tokyo', latitude: 35.6762, longitude: 139.6503 };
const SYDNEY: CityAnchor = {
  country: 'AU',
  city: 'Sydney',
  latitude: -33.8688,
  longitude: 151.2093,
};
const SAO_PAULO: CityAnchor = {
  country: 'BR',
  city: 'Sao Paulo',
  latitude: -23.5505,
  longitude: -46.6333,
};
const JOHANNESBURG: CityAnchor = {
  country: 'ZA',
  city: 'Johannesburg',
  latitude: -26.2041,
  longitude: 28.0473,
};
const MUMBAI: CityAnchor = { country: 'IN', city: 'Mumbai', latitude: 19.076, longitude: 72.8777 };
const BERLIN: CityAnchor = { country: 'DE', city: 'Berlin', latitude: 52.52, longitude: 13.405 };

const CITY_ANCHORS: CityAnchor[] = [
  NEW_YORK,
  LONDON,
  TOKYO,
  SYDNEY,
  SAO_PAULO,
  JOHANNESBURG,
  MUMBAI,
  BERLIN,
];

// Explicit, named fixtures (RFC 5737 TEST-NET-2 addresses not already used
// by ipReputation.provider.ts's malicious set) so tests can construct a
// clear, deterministic impossible-travel scenario (NY <-> Tokyo) without
// depending on hash placement.
const EXPLICIT_FIXTURES: Record<string, CityAnchor> = {
  '198.51.100.10': NEW_YORK,
  '198.51.100.20': TOKYO,
};

/**
 * Fully deterministic — never Math.random(). Private/reserved IPs resolve
 * to null (no location), matching the interface contract: callers must
 * treat that as "no evidence available," never as coordinates (0, 0).
 */
export class MockGeoLocationProvider implements IGeoLocationProvider {
  readonly providerName = 'mock-geolocation';

  async locate(ip: string): Promise<GeoLocation | null> {
    if (isPrivateOrReservedIp(ip)) return null;

    const fixture = EXPLICIT_FIXTURES[ip];
    if (fixture) {
      return {
        latitude: fixture.latitude,
        longitude: fixture.longitude,
        country: fixture.country,
        city: fixture.city,
      };
    }

    const hash = deterministicHash(ip);
    // The `?? NEW_YORK` fallback is unreachable in practice (the modulo of
    // a non-empty fixed array's length is always a valid index) — it just
    // satisfies noUncheckedIndexedAccess honestly instead of asserting.
    const anchor = CITY_ANCHORS[hash % CITY_ANCHORS.length] ?? NEW_YORK;
    // Small deterministic jitter (up to ~0.1 degrees, ~11km) so distinct
    // IPs mapped to the same anchor city aren't literally the same point,
    // while remaining fully reproducible for the same IP.
    const jitterLat = ((hash >> 8) % 100) / 1000;
    const jitterLon = ((hash >> 16) % 100) / 1000;

    return {
      latitude: anchor.latitude + jitterLat,
      longitude: anchor.longitude + jitterLon,
      country: anchor.country,
      city: anchor.city,
    };
  }
}

export const mockGeoLocationProvider = new MockGeoLocationProvider();
