import { getDomainReputationProvider } from '../../integrations/domainReputation.provider';
import type { IDomainReputationProvider } from '../../integrations/types';
import { lookupReputation } from '../reputationLookup';
import { RULE_IDS } from '../ruleIds';
import type { DetectionContext, DetectionOutcome, IDetectionRule } from '../types';

function extractDomain(metadata: unknown): string | null {
  if (typeof metadata !== 'object' || metadata === null) return null;
  const domain = (metadata as Record<string, unknown>).domain;
  return typeof domain === 'string' && domain.trim().length > 0 ? domain.trim() : null;
}

export class DomainReputationDetector implements IDetectionRule {
  readonly ruleId = RULE_IDS.DOMAIN_REPUTATION;
  readonly name = 'Domain reputation detector';
  readonly interestedEventTypes = ['SUSPICIOUS_DOMAIN'] as const;
  readonly enabled = true;

  constructor(
    private readonly provider: IDomainReputationProvider = getDomainReputationProvider(),
  ) {}

  async evaluate(context: DetectionContext): Promise<DetectionOutcome> {
    const { event } = context;
    const domain = extractDomain(event.metadata);
    if (!domain) {
      return { status: 'not_applicable', reason: 'Event metadata has no usable "domain" field' };
    }

    let result;
    try {
      result = await lookupReputation(domain, 'DOMAIN', (d) => this.provider.check(d));
    } catch (err) {
      return {
        status: 'provider_unavailable',
        reason: `Domain reputation provider error: ${err instanceof Error ? err.message : 'unknown error'}`,
      };
    }

    if (!result.malicious) {
      return { status: 'no_finding' };
    }

    return {
      status: 'finding',
      finding: {
        ruleId: this.ruleId,
        reason: `Domain ${domain} matched known-malicious reputation (${result.provider}, confidence ${result.confidence})`,
        evidence: {
          domain,
          confidence: result.confidence,
          categories: result.categories,
          provider: result.provider,
          fromCache: result.fromCache,
        },
        triggeringEventIds: [event.id],
        subject: { sourceIp: event.sourceIp, domain },
        dedupeDimensions: ['domain', domain],
      },
    };
  }
}

export const domainReputationDetector = new DomainReputationDetector();
