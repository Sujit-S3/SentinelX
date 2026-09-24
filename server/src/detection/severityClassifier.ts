import type { AlertSeverity } from '@prisma/client';
import { RULE_IDS } from './ruleIds';
import type { DetectionFinding } from './types';

/**
 * The single place AlertSeverity is decided. No detector sets severity
 * itself (see the *.detector.ts files — they only produce evidence); this
 * function reads that evidence and applies small, fixed, documented
 * thresholds per rule. Deliberately not a single opaque weighted score —
 * each branch below is independently readable and testable, and the
 * mapping from evidence to severity for a given rule never depends on any
 * other rule's evidence.
 */
export function classifySeverity(finding: DetectionFinding): AlertSeverity {
  switch (finding.ruleId) {
    case RULE_IDS.BRUTE_FORCE_LOGIN:
      return classifyBruteForce(finding);
    case RULE_IDS.SUSPICIOUS_LOGIN:
      return classifySuspiciousLogin(finding);
    case RULE_IDS.IMPOSSIBLE_TRAVEL:
      return classifyImpossibleTravel(finding);
    case RULE_IDS.IP_REPUTATION:
    case RULE_IDS.DOMAIN_REPUTATION:
      return classifyReputation(finding);
    case RULE_IDS.ANOMALOUS_ACTIVITY:
      return classifyAnomaly(finding);
    default:
      // Unrecognized ruleId (shouldn't happen — a code/config gap, not
      // confirmed evidence of anything). Cautious, non-CRITICAL default.
      return 'MEDIUM';
  }
}

function classifyBruteForce(finding: DetectionFinding): AlertSeverity {
  const evidence = finding.evidence as { ipFailureCount?: number; accountFailureCount?: number };
  const maxCount = Math.max(evidence.ipFailureCount ?? 0, evidence.accountFailureCount ?? 0);
  if (maxCount >= 20) return 'CRITICAL';
  if (maxCount >= 10) return 'HIGH';
  return 'MEDIUM';
}

function classifySuspiciousLogin(finding: DetectionFinding): AlertSeverity {
  const evidence = finding.evidence as { priorFailureCount?: number; isNewSourceIp?: boolean };
  const priorFailures = evidence.priorFailureCount ?? 0;
  if (priorFailures > 0 && evidence.isNewSourceIp) return 'HIGH';
  if (priorFailures > 0) return 'MEDIUM';
  return 'LOW';
}

function classifyImpossibleTravel(finding: DetectionFinding): AlertSeverity {
  const evidence = finding.evidence as {
    requiredSpeedKmh?: number;
    maxPlausibleSpeedKmh?: number;
  };
  const speed = evidence.requiredSpeedKmh ?? 0;
  const threshold = evidence.maxPlausibleSpeedKmh ?? 1;
  const ratio = threshold > 0 ? speed / threshold : Number.POSITIVE_INFINITY;
  // Wildly beyond plausible (e.g. two continents within minutes) vs.
  // borderline-but-still-impossible.
  if (ratio >= 5) return 'CRITICAL';
  return 'HIGH';
}

function classifyReputation(finding: DetectionFinding): AlertSeverity {
  const evidence = finding.evidence as { confidence?: number };
  const confidence = evidence.confidence ?? 0;
  if (confidence >= 90) return 'CRITICAL';
  if (confidence >= 70) return 'HIGH';
  return 'MEDIUM';
}

function classifyAnomaly(finding: DetectionFinding): AlertSeverity {
  const evidence = finding.evidence as { zScore?: number };
  const magnitude = Math.abs(evidence.zScore ?? 0);
  if (magnitude >= 6) return 'HIGH';
  return 'MEDIUM';
}
