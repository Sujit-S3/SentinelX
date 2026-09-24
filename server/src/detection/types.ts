import type { EventType, Prisma } from '@prisma/client';
import type { SafeSecurityEvent } from '../services/securityEvent.service';

export interface DetectionContext {
  /** The SecurityEvent that triggered this detection pass. Detectors that
   *  need more history query repositories themselves, scoped to bounded
   *  time windows — this context deliberately does not carry a pre-fetched
   *  blob of "everything that might be relevant." */
  event: SafeSecurityEvent;
}

export interface DetectionSubject {
  sourceIp?: string;
  userId?: string;
  domain?: string;
}

export interface DetectionFinding {
  ruleId: string;
  /** Short, human-readable summary — becomes the Alert.description. */
  reason: string;
  /** Structured, rule-specific facts (counts, thresholds, scores). Read by
   *  SeverityClassifier to compute the final AlertSeverity — a detector
   *  never sets severity itself. */
  evidence: Prisma.InputJsonObject;
  /** SecurityEvent ids this finding is based on — become AlertEvent links. */
  triggeringEventIds: string[];
  subject: DetectionSubject;
  /** Ordered parts identifying "what this finding is about" (e.g. ['ip',
   *  '203.0.113.7']), used by AlertService to build the dedup key. Detectors
   *  provide raw dimension values; the time-bucketing that turns this into
   *  an actual dedupe key is centralized in services/alert.service.ts. */
  dedupeDimensions: string[];
}

/**
 * Every possible detector result is an explicit, named status — never just
 * true/false. A detector that can't reach a provider or lacks enough
 * history to say anything must never be indistinguishable from "checked
 * and found nothing," and must never be treated as a malicious finding.
 */
export type DetectionOutcome =
  | { status: 'finding'; finding: DetectionFinding }
  | { status: 'no_finding' }
  | { status: 'insufficient_data'; reason: string }
  | { status: 'not_applicable'; reason: string }
  | { status: 'provider_unavailable'; reason: string };

export interface IDetectionRule {
  readonly ruleId: string;
  readonly name: string;
  /** Which SecurityEvent types the registry dispatches this detector for —
   *  keeps the orchestrator from running every detector on every event. */
  readonly interestedEventTypes: readonly EventType[];
  readonly enabled: boolean;
  evaluate(context: DetectionContext): Promise<DetectionOutcome>;
}
