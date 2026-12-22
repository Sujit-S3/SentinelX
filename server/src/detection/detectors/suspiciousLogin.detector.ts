import { config } from '../../config';
import { securityEventRepository } from '../../repositories/securityEvent.repository';
import { RULE_IDS } from '../ruleIds';
import type { DetectionContext, DetectionOutcome, IDetectionRule } from '../types';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const KNOWN_IP_LOOKUP_LIMIT = 1000;

/**
 * Two independent, deterministic signals on a successful login:
 *   1. It was immediately preceded by a burst of failed attempts for the
 *      same account (the "attacker finally guessed it" pattern).
 *   2. It comes from a source IP never seen for this user within a bounded
 *      lookback window.
 * Geographic distance and IP/domain reputation are deliberately NOT
 * duplicated here — those are the impossible-travel and reputation
 * detectors' own responsibility.
 */
export class SuspiciousLoginDetector implements IDetectionRule {
  readonly ruleId = RULE_IDS.SUSPICIOUS_LOGIN;
  readonly name = 'Suspicious login detector';
  readonly interestedEventTypes = ['LOGIN_SUCCESS'] as const;
  readonly enabled = true;

  async evaluate(context: DetectionContext): Promise<DetectionOutcome> {
    const { event } = context;
    if (!event.userId) {
      return { status: 'not_applicable', reason: 'LOGIN_SUCCESS event has no associated user' };
    }

    const { priorFailuresThreshold, windowSeconds, ipHistoryDays } =
      config.detection.suspiciousLogin;

    const failureSince = new Date(event.createdAt.getTime() - windowSeconds * 1000);
    const priorFailureCount = await securityEventRepository.countSince(
      'LOGIN_FAILURE',
      { userId: event.userId },
      failureSince,
    );

    const historySince = new Date(event.createdAt.getTime() - ipHistoryDays * MS_PER_DAY);
    const priorSuccess = await securityEventRepository.findMostRecentByTypeAndUser(
      'LOGIN_SUCCESS',
      event.userId,
      event.createdAt,
      event.id,
    );

    // No prior successful login at all -> every IP is trivially "new." Not
    // inherently suspicious (this is just the account's first login), so
    // the new-IP signal is suppressed rather than flooding new accounts.
    let isNewSourceIp = false;
    if (priorSuccess) {
      const knownIps = await securityEventRepository.findDistinctSourceIpsSince(
        'LOGIN_SUCCESS',
        event.userId,
        historySince,
        KNOWN_IP_LOOKUP_LIMIT,
      );
      isNewSourceIp = !knownIps.includes(event.sourceIp);
    }

    const priorFailuresTriggered = priorFailureCount >= priorFailuresThreshold;
    if (!priorFailuresTriggered && !isNewSourceIp) {
      return { status: 'no_finding' };
    }

    const reasonParts: string[] = [];
    if (priorFailuresTriggered) {
      reasonParts.push(`${priorFailureCount} failed login(s) immediately before this success`);
    }
    if (isNewSourceIp) {
      reasonParts.push(`source IP not seen for this user in the last ${ipHistoryDays} days`);
    }

    return {
      status: 'finding',
      finding: {
        ruleId: this.ruleId,
        reason: reasonParts.join('; '),
        evidence: {
          priorFailureCount,
          priorFailuresThreshold,
          windowSeconds,
          isNewSourceIp,
          ipHistoryDays,
          hasPriorSuccessfulLogin: priorSuccess !== null,
          sourceIp: event.sourceIp,
          userId: event.userId,
        },
        triggeringEventIds: [event.id],
        subject: { sourceIp: event.sourceIp, userId: event.userId },
        dedupeDimensions: ['user', event.userId],
      },
    };
  }
}

export const suspiciousLoginDetector = new SuspiciousLoginDetector();
