import { getIpReputationProvider } from '../../integrations/ipReputation.provider';
import type { IIpReputationProvider } from '../../integrations/types';
import { lookupReputation } from '../reputationLookup';
import { RULE_IDS } from '../ruleIds';
import type { DetectionContext, DetectionOutcome, IDetectionRule } from '../types';

const RELEVANT_EVENT_TYPES = ['LOGIN_FAILURE', 'SUSPICIOUS_IP', 'API_ABUSE'] as const;

export class IpReputationDetector implements IDetectionRule {
  readonly ruleId = RULE_IDS.IP_REPUTATION;
  readonly name = 'IP reputation detector';
  readonly interestedEventTypes = RELEVANT_EVENT_TYPES;
  readonly enabled = true;

  constructor(private readonly provider: IIpReputationProvider = getIpReputationProvider()) {}

  async evaluate(context: DetectionContext): Promise<DetectionOutcome> {
    const { event } = context;

    let result;
    try {
      result = await lookupReputation(event.sourceIp, 'IP', (ip) => this.provider.check(ip));
    } catch (err) {
      return {
        status: 'provider_unavailable',
        reason: `IP reputation provider error: ${err instanceof Error ? err.message : 'unknown error'}`,
      };
    }

    if (!result.malicious) {
      return { status: 'no_finding' };
    }

    return {
      status: 'finding',
      finding: {
        ruleId: this.ruleId,
        reason: `Source IP ${event.sourceIp} matched known-malicious reputation (${result.provider}, confidence ${result.confidence})`,
        evidence: {
          sourceIp: event.sourceIp,
          confidence: result.confidence,
          categories: result.categories,
          provider: result.provider,
          fromCache: result.fromCache,
        },
        triggeringEventIds: [event.id],
        subject: { sourceIp: event.sourceIp, userId: event.userId ?? undefined },
        dedupeDimensions: ['ip', event.sourceIp],
      },
    };
  }
}

export const ipReputationDetector = new IpReputationDetector();
