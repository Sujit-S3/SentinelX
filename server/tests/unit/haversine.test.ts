import { describe, expect, it } from 'vitest';
import { haversineDistanceKm } from '../../src/utils/haversine';

const NEW_YORK = { latitude: 40.7128, longitude: -74.006 };
const LOS_ANGELES = { latitude: 34.0522, longitude: -118.2437 };
const LONDON = { latitude: 51.5074, longitude: -0.1278 };

describe('haversineDistanceKm', () => {
  it('returns 0 for identical coordinates', () => {
    expect(haversineDistanceKm(NEW_YORK, NEW_YORK)).toBe(0);
  });

  it('computes a known real-world distance within a reasonable tolerance (NYC to LA, ~3936km)', () => {
    const distance = haversineDistanceKm(NEW_YORK, LOS_ANGELES);
    expect(distance).toBeGreaterThan(3850);
    expect(distance).toBeLessThan(4000);
  });

  it('computes a known real-world distance within a reasonable tolerance (NYC to London, ~5570km)', () => {
    const distance = haversineDistanceKm(NEW_YORK, LONDON);
    expect(distance).toBeGreaterThan(5500);
    expect(distance).toBeLessThan(5650);
  });

  it('is symmetric: distance(a, b) === distance(b, a)', () => {
    const ab = haversineDistanceKm(NEW_YORK, LOS_ANGELES);
    const ba = haversineDistanceKm(LOS_ANGELES, NEW_YORK);
    expect(ab).toBeCloseTo(ba, 10);
  });

  it('a nearby distance is much smaller than, and never exceeds, a cross-country one', () => {
    const nearby = { latitude: 40.73, longitude: -74.02 }; // a few km from New York
    const shortDistance = haversineDistanceKm(NEW_YORK, nearby);
    const longDistance = haversineDistanceKm(NEW_YORK, LOS_ANGELES);
    expect(shortDistance).toBeLessThan(10);
    expect(shortDistance).toBeLessThan(longDistance);
  });
});
