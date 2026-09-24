import { describe, expect, it } from 'vitest';
import { MockGeoLocationProvider } from '../../src/integrations/geoLocation.provider';

describe('MockGeoLocationProvider', () => {
  const provider = new MockGeoLocationProvider();

  it('returns null for a private IP', async () => {
    const result = await provider.locate('10.0.0.5');
    expect(result).toBeNull();
  });

  it('resolves the explicit New York fixture IP to New York', async () => {
    const result = await provider.locate('198.51.100.10');
    expect(result?.city).toBe('New York');
    expect(result?.country).toBe('US');
  });

  it('resolves the explicit Tokyo fixture IP to Tokyo', async () => {
    const result = await provider.locate('198.51.100.20');
    expect(result?.city).toBe('Tokyo');
    expect(result?.country).toBe('JP');
  });

  it('the two fixture IPs resolve to meaningfully different coordinates', async () => {
    const ny = await provider.locate('198.51.100.10');
    const tokyo = await provider.locate('198.51.100.20');
    expect(Math.abs((ny?.latitude ?? 0) - (tokyo?.latitude ?? 0))).toBeGreaterThan(1);
  });

  it('is deterministic: the same unknown IP resolves to the same location every time', async () => {
    const first = await provider.locate('45.33.12.99');
    const second = await provider.locate('45.33.12.99');
    expect(first).toEqual(second);
  });

  it('returns valid latitude/longitude ranges for an arbitrary public IP', async () => {
    const result = await provider.locate('45.33.12.99');
    expect(result?.latitude).toBeGreaterThanOrEqual(-90);
    expect(result?.latitude).toBeLessThanOrEqual(90);
    expect(result?.longitude).toBeGreaterThanOrEqual(-180);
    expect(result?.longitude).toBeLessThanOrEqual(180);
  });
});
