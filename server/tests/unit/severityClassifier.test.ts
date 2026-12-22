import type { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { RULE_IDS } from '../../src/detection/ruleIds';
import { classifySeverity } from '../../src/detection/severityClassifier';
import type { DetectionFinding } from '../../src/detection/types';

function makeFinding(ruleId: string, evidence: Prisma.InputJsonObject): DetectionFinding {
  return {
    ruleId,
    reason: 'test',
    evidence,
    triggeringEventIds: ['evt-1'],
    subject: {},
    dedupeDimensions: ['test'],
  };
}

describe('classifySeverity', () => {
  describe('BRUTE_FORCE_LOGIN', () => {
    it('below 10 -> MEDIUM', () => {
      expect(classifySeverity(makeFinding(RULE_IDS.BRUTE_FORCE_LOGIN, { ipFailureCount: 9 }))).toBe(
        'MEDIUM',
      );
    });
    it('exactly 10 -> HIGH', () => {
      expect(
        classifySeverity(makeFinding(RULE_IDS.BRUTE_FORCE_LOGIN, { ipFailureCount: 10 })),
      ).toBe('HIGH');
    });
    it('just below 20 -> HIGH', () => {
      expect(
        classifySeverity(makeFinding(RULE_IDS.BRUTE_FORCE_LOGIN, { ipFailureCount: 19 })),
      ).toBe('HIGH');
    });
    it('exactly 20 -> CRITICAL', () => {
      expect(
        classifySeverity(makeFinding(RULE_IDS.BRUTE_FORCE_LOGIN, { ipFailureCount: 20 })),
      ).toBe('CRITICAL');
    });
    it('uses the larger of ipFailureCount/accountFailureCount', () => {
      expect(
        classifySeverity(
          makeFinding(RULE_IDS.BRUTE_FORCE_LOGIN, { ipFailureCount: 2, accountFailureCount: 25 }),
        ),
      ).toBe('CRITICAL');
    });
  });

  describe('SUSPICIOUS_LOGIN', () => {
    it('neither signal -> LOW', () => {
      expect(
        classifySeverity(
          makeFinding(RULE_IDS.SUSPICIOUS_LOGIN, { priorFailureCount: 0, isNewSourceIp: false }),
        ),
      ).toBe('LOW');
    });
    it('new IP only -> LOW', () => {
      expect(
        classifySeverity(
          makeFinding(RULE_IDS.SUSPICIOUS_LOGIN, { priorFailureCount: 0, isNewSourceIp: true }),
        ),
      ).toBe('LOW');
    });
    it('prior failures only -> MEDIUM', () => {
      expect(
        classifySeverity(
          makeFinding(RULE_IDS.SUSPICIOUS_LOGIN, { priorFailureCount: 3, isNewSourceIp: false }),
        ),
      ).toBe('MEDIUM');
    });
    it('both signals together -> HIGH', () => {
      expect(
        classifySeverity(
          makeFinding(RULE_IDS.SUSPICIOUS_LOGIN, { priorFailureCount: 3, isNewSourceIp: true }),
        ),
      ).toBe('HIGH');
    });
  });

  describe('IMPOSSIBLE_TRAVEL', () => {
    it('just over the plausible-speed threshold -> HIGH', () => {
      expect(
        classifySeverity(
          makeFinding(RULE_IDS.IMPOSSIBLE_TRAVEL, {
            requiredSpeedKmh: 1200,
            maxPlausibleSpeedKmh: 1000,
          }),
        ),
      ).toBe('HIGH');
    });
    it('exactly 5x the threshold -> CRITICAL', () => {
      expect(
        classifySeverity(
          makeFinding(RULE_IDS.IMPOSSIBLE_TRAVEL, {
            requiredSpeedKmh: 5000,
            maxPlausibleSpeedKmh: 1000,
          }),
        ),
      ).toBe('CRITICAL');
    });
    it('wildly beyond the threshold -> CRITICAL', () => {
      expect(
        classifySeverity(
          makeFinding(RULE_IDS.IMPOSSIBLE_TRAVEL, {
            requiredSpeedKmh: 50000,
            maxPlausibleSpeedKmh: 1000,
          }),
        ),
      ).toBe('CRITICAL');
    });
  });

  describe('IP_REPUTATION / DOMAIN_REPUTATION', () => {
    it.each([RULE_IDS.IP_REPUTATION, RULE_IDS.DOMAIN_REPUTATION])(
      '%s: confidence below 70 -> MEDIUM',
      (ruleId) => {
        expect(classifySeverity(makeFinding(ruleId, { confidence: 65 }))).toBe('MEDIUM');
      },
    );
    it.each([RULE_IDS.IP_REPUTATION, RULE_IDS.DOMAIN_REPUTATION])(
      '%s: confidence exactly 70 -> HIGH',
      (ruleId) => {
        expect(classifySeverity(makeFinding(ruleId, { confidence: 70 }))).toBe('HIGH');
      },
    );
    it.each([RULE_IDS.IP_REPUTATION, RULE_IDS.DOMAIN_REPUTATION])(
      '%s: confidence exactly 90 -> CRITICAL',
      (ruleId) => {
        expect(classifySeverity(makeFinding(ruleId, { confidence: 90 }))).toBe('CRITICAL');
      },
    );
  });

  describe('ANOMALOUS_ACTIVITY', () => {
    it('zScore magnitude below 6 -> MEDIUM', () => {
      expect(classifySeverity(makeFinding(RULE_IDS.ANOMALOUS_ACTIVITY, { zScore: 3.5 }))).toBe(
        'MEDIUM',
      );
    });
    it('zScore exactly 6 -> HIGH', () => {
      expect(classifySeverity(makeFinding(RULE_IDS.ANOMALOUS_ACTIVITY, { zScore: 6 }))).toBe(
        'HIGH',
      );
    });
    it('a large negative zScore (magnitude >= 6) -> HIGH', () => {
      expect(classifySeverity(makeFinding(RULE_IDS.ANOMALOUS_ACTIVITY, { zScore: -7 }))).toBe(
        'HIGH',
      );
    });
  });

  it('falls back to MEDIUM for an unrecognized ruleId — never CRITICAL for an unknown rule', () => {
    expect(classifySeverity(makeFinding('SOME_UNKNOWN_RULE', {}))).toBe('MEDIUM');
  });
});
