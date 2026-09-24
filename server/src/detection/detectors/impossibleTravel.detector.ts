import { config } from '../../config';
import { mockGeoLocationProvider } from '../../integrations/geoLocation.provider';
import type { GeoLocation, IGeoLocationProvider } from '../../integrations/types';
import { securityEventRepository } from '../../repositories/securityEvent.repository';
import { haversineDistanceKm } from '../../utils/haversine';
import { RULE_IDS } from '../ruleIds';
import type { DetectionContext, DetectionOutcome, IDetectionRule } from '../types';

// Floors the elapsed time used in the speed calculation so two logins
// within the same second don't divide by (near) zero — genuinely
// near-simultaneous far-apart logins should still register as a very
// high, finite, clearly-over-threshold speed, not NaN/Infinity.
const MIN_ELAPSED_MS = 1000;

/**
 * Resolves geo for both IPs on demand via IGeoLocationProvider rather than
 * relying on any persisted lat/lon — SecurityEvent has no such columns
 * (only free-text geoCountry/geoCity, which are never populated by
 * anything in this codebase), and adding them would be a schema change
 * this detector doesn't actually need. Never infers "impossible" purely
 * from differing countries — always a real great-circle distance vs.
 * elapsed time.
 */
export class ImpossibleTravelDetector implements IDetectionRule {
  readonly ruleId = RULE_IDS.IMPOSSIBLE_TRAVEL;
  readonly name = 'Impossible travel detector';
  readonly interestedEventTypes = ['LOGIN_SUCCESS'] as const;
  readonly enabled = true;

  constructor(private readonly geoProvider: IGeoLocationProvider = mockGeoLocationProvider) {}

  async evaluate(context: DetectionContext): Promise<DetectionOutcome> {
    const { event } = context;
    if (!event.userId) {
      return { status: 'not_applicable', reason: 'LOGIN_SUCCESS event has no associated user' };
    }

    const previous = await securityEventRepository.findMostRecentByTypeAndUser(
      'LOGIN_SUCCESS',
      event.userId,
      event.createdAt,
      event.id,
    );
    if (!previous) {
      return {
        status: 'insufficient_data',
        reason: 'No prior successful login to compare against',
      };
    }

    if (previous.sourceIp === event.sourceIp) {
      return { status: 'no_finding' };
    }

    let previousLocation: GeoLocation | null;
    let currentLocation: GeoLocation | null;
    try {
      [previousLocation, currentLocation] = await Promise.all([
        this.geoProvider.locate(previous.sourceIp),
        this.geoProvider.locate(event.sourceIp),
      ]);
    } catch (err) {
      return {
        status: 'provider_unavailable',
        reason: `Geolocation provider error: ${err instanceof Error ? err.message : 'unknown error'}`,
      };
    }

    if (!previousLocation || !currentLocation) {
      return {
        status: 'insufficient_data',
        reason: 'Could not resolve geolocation for one or both source IPs',
      };
    }

    const distanceKm = haversineDistanceKm(previousLocation, currentLocation);
    const elapsedMs = Math.max(
      event.createdAt.getTime() - previous.createdAt.getTime(),
      MIN_ELAPSED_MS,
    );
    const elapsedHours = elapsedMs / 3_600_000;
    const requiredSpeedKmh = distanceKm / elapsedHours;
    const { maxSpeedKmh } = config.detection.impossibleTravel;

    if (requiredSpeedKmh <= maxSpeedKmh) {
      return { status: 'no_finding' };
    }

    const currentPlace = currentLocation.city ?? currentLocation.country ?? event.sourceIp;

    return {
      status: 'finding',
      finding: {
        ruleId: this.ruleId,
        reason: `Login from ${currentPlace} implies ~${Math.round(requiredSpeedKmh)} km/h travel from the previous login, ${Math.round(elapsedMs / 60_000)} minute(s) earlier`,
        evidence: {
          distanceKm: Math.round(distanceKm * 100) / 100,
          elapsedSeconds: Math.round(elapsedMs / 1000),
          requiredSpeedKmh: Math.round(requiredSpeedKmh * 100) / 100,
          maxPlausibleSpeedKmh: maxSpeedKmh,
          previousSourceIp: previous.sourceIp,
          previousLocation: { country: previousLocation.country, city: previousLocation.city },
          currentSourceIp: event.sourceIp,
          currentLocation: { country: currentLocation.country, city: currentLocation.city },
        },
        triggeringEventIds: [previous.id, event.id],
        subject: { sourceIp: event.sourceIp, userId: event.userId },
        dedupeDimensions: ['user', event.userId],
      },
    };
  }
}

export const impossibleTravelDetector = new ImpossibleTravelDetector();
