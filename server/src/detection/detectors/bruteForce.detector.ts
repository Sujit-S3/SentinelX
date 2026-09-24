import { config } from '../../config';
import { securityEventRepository } from '../../repositories/securityEvent.repository';
import { RULE_IDS } from '../ruleIds';
import type { DetectionContext, DetectionOutcome, IDetectionRule } from '../types';

/**
 * Deliberately independent from loginProtection.service.ts's Redis sliding
 * window: that mechanism exists for the *synchronous* lockout decision made
 * inline during a login request, keyed to auth's own Redis counters, and
 * only ever sees failures from the live login flow. This detector instead
 * queries SecurityEvent rows directly (via the existing indexed
 * [sourceIp,createdAt] / [userId,createdAt] queries) so brute-force
 * detection also covers LOGIN_FAILURE events ingested through
 * POST /api/events, and doesn't depend on auth's Redis keys being
 * available. The *concept* (N failures in a window) is reused; the
 * mechanism and its config are intentionally separate — see
 * config.detection.bruteForce vs config.auth.lockout.
 */
export class BruteForceLoginDetector implements IDetectionRule {
  readonly ruleId = RULE_IDS.BRUTE_FORCE_LOGIN;
  readonly name = 'Brute-force login detector';
  readonly interestedEventTypes = ['LOGIN_FAILURE'] as const;
  readonly enabled = true;

  async evaluate(context: DetectionContext): Promise<DetectionOutcome> {
    const { event } = context;
    const { ipThreshold, accountThreshold, windowSeconds } = config.detection.bruteForce;
    const since = new Date(event.createdAt.getTime() - windowSeconds * 1000);

    const ipFailureCount = await securityEventRepository.countSince(
      'LOGIN_FAILURE',
      { sourceIp: event.sourceIp },
      since,
    );
    const accountFailureCount = event.userId
      ? await securityEventRepository.countSince(
          'LOGIN_FAILURE',
          { userId: event.userId },
          since,
        )
      : 0;

    const ipThresholdCrossed = ipFailureCount >= ipThreshold;
    const accountThresholdCrossed = event.userId !== null && accountFailureCount >= accountThreshold;

    if (!ipThresholdCrossed && !accountThresholdCrossed) {
      return { status: 'no_finding' };
    }

    const triggeredBy: string[] = [
      ...(ipThresholdCrossed ? ['ip'] : []),
      ...(accountThresholdCrossed ? ['account'] : []),
    ];

    // IP is the dedup dimension when both cross: usually the broader,
    // more actionable signal, and gives deterministic behavior without
    // needing two separate findings for one triggering event.
    const dedupeDimensions = ipThresholdCrossed
      ? ['ip', event.sourceIp]
      : ['account', event.userId as string];

    const reason = ipThresholdCrossed
      ? `${ipFailureCount} failed logins from ${event.sourceIp} in the last ${windowSeconds}s`
      : `${accountFailureCount} failed logins for this account in the last ${windowSeconds}s`;

    return {
      status: 'finding',
      finding: {
        ruleId: this.ruleId,
        reason,
        evidence: {
          ipFailureCount,
          accountFailureCount,
          windowSeconds,
          ipThreshold,
          accountThreshold,
          triggeredBy,
          sourceIp: event.sourceIp,
          userId: event.userId,
        },
        triggeringEventIds: [event.id],
        subject: { sourceIp: event.sourceIp, userId: event.userId ?? undefined },
        dedupeDimensions,
      },
    };
  }
}

export const bruteForceLoginDetector = new BruteForceLoginDetector();
