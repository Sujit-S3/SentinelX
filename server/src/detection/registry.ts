import type { EventType } from '@prisma/client';
import type { IDetectionRule } from './types';

/**
 * Holds the set of known detectors and answers "which of you care about
 * this event type" — the mechanism that keeps the orchestrator from
 * invoking every detector for every event (see detection/orchestrator.ts).
 */
export class DetectorRegistry {
  private readonly detectors: IDetectionRule[] = [];

  register(detector: IDetectionRule): void {
    this.detectors.push(detector);
  }

  getDetectorsFor(eventType: EventType): IDetectionRule[] {
    return this.detectors.filter(
      (detector) => detector.enabled && detector.interestedEventTypes.includes(eventType),
    );
  }

  getAll(): readonly IDetectionRule[] {
    return this.detectors;
  }
}
