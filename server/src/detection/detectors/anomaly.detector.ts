import { config } from '../../config';
import { securityEventRepository } from '../../repositories/securityEvent.repository';
import { RULE_IDS } from '../ruleIds';
import type { DetectionContext, DetectionOutcome, IDetectionRule } from '../types';

const HOUR_MS = 60 * 60 * 1000;
const RELEVANT_EVENT_TYPES = ['LOGIN_SUCCESS', 'LOGIN_FAILURE', 'API_ABUSE'] as const;
// Defensive cap independent of the time-window bound above — see
// securityEventRepository.findCreatedAtsSince.
const MAX_SAMPLE_ROWS = 5000;

function bucketOf(date: Date): number {
  return Math.floor(date.getTime() / HOUR_MS);
}

/**
 * Transparent statistics, not machine learning: fixed, epoch-aligned
 * hourly buckets (not a continuous sliding window) of event counts per
 * user-or-IP, compared against the mean/stddev of prior *complete* hours
 * via a z-score. Explainable and bounded on purpose — see
 * docs/architecture.md's Detection Engine Architecture section.
 */
export class AnomalyDetector implements IDetectionRule {
  readonly ruleId = RULE_IDS.ANOMALOUS_ACTIVITY;
  readonly name = 'Anomaly detector';
  readonly interestedEventTypes = RELEVANT_EVENT_TYPES;
  readonly enabled = true;

  async evaluate(context: DetectionContext): Promise<DetectionOutcome> {
    const { event } = context;
    const { baselineWindowHours, minSamples, zScoreThreshold } = config.detection.anomaly;

    const dimension = event.userId ? { userId: event.userId } : { sourceIp: event.sourceIp };
    const since = new Date(event.createdAt.getTime() - baselineWindowHours * HOUR_MS);

    const timestamps = await securityEventRepository.findCreatedAtsSince(
      event.type,
      dimension,
      since,
      MAX_SAMPLE_ROWS,
    );

    const currentBucket = bucketOf(event.createdAt);
    const counts = new Map<number, number>();
    for (const ts of timestamps) {
      const bucket = bucketOf(ts);
      counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
    }

    // The triggering event's own (still-accumulating) hour is excluded
    // from the baseline — comparing it against itself would be circular.
    const priorCounts = [...counts.entries()]
      .filter(([bucket]) => bucket !== currentBucket)
      .map(([, count]) => count);

    if (priorCounts.length < minSamples) {
      return {
        status: 'insufficient_data',
        reason: `Only ${priorCounts.length} complete hourly sample(s) available, need at least ${minSamples}`,
      };
    }

    const mean = priorCounts.reduce((sum, c) => sum + c, 0) / priorCounts.length;
    const variance =
      priorCounts.reduce((sum, c) => sum + (c - mean) ** 2, 0) / priorCounts.length;
    const stddev = Math.sqrt(variance);
    const currentCount = counts.get(currentBucket) ?? 0;

    if (stddev === 0) {
      // No variance in the baseline -> a z-score is mathematically
      // undefined. Never invent an anomaly from a division by zero, no
      // matter how far currentCount sits from a constant baseline.
      return { status: 'no_finding' };
    }

    const zScore = (currentCount - mean) / stddev;
    if (Math.abs(zScore) < zScoreThreshold) {
      return { status: 'no_finding' };
    }

    const dimensionLabel = event.userId ? 'user' : 'ip';
    const dimensionValue = event.userId ?? event.sourceIp;

    return {
      status: 'finding',
      finding: {
        ruleId: this.ruleId,
        reason: `${event.type} volume for this ${dimensionLabel} is ${currentCount} in the current hour vs. a baseline mean of ${mean.toFixed(2)} (z=${zScore.toFixed(2)})`,
        evidence: {
          eventType: event.type,
          dimension: dimensionLabel,
          dimensionValue,
          currentCount,
          baselineMean: Math.round(mean * 100) / 100,
          baselineStddev: Math.round(stddev * 100) / 100,
          sampleCount: priorCounts.length,
          zScore: Math.round(zScore * 100) / 100,
          zScoreThreshold,
        },
        triggeringEventIds: [event.id],
        subject: event.userId ? { userId: event.userId } : { sourceIp: event.sourceIp },
        dedupeDimensions: [dimensionLabel, dimensionValue],
      },
    };
  }
}

export const anomalyDetector = new AnomalyDetector();
