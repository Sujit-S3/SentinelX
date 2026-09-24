import { createAlertFromFinding } from '../services/alert.service';
import { getEventById } from '../services/securityEvent.service';
import { logger } from '../utils/logger';
import { defaultRegistry } from './defaultRegistry';
import type { DetectorRegistry } from './registry';

/**
 * Runs every detector interested in this event's type, isolating failures
 * per detector — one detector throwing must never prevent the others from
 * running or silently discard the whole batch's results. Only a failure to
 * load the event itself propagates out (to BullMQ's job-level retry); a
 * detector's own errors are logged and treated as "no finding," never as
 * a confirmed malicious result.
 *
 * `registry` is injectable (defaults to the application's real registry)
 * so tests can exercise the isolation behavior with small fake detectors
 * instead of the full detection suite.
 */
export async function runDetectionForEvent(
  eventId: string,
  registry: DetectorRegistry = defaultRegistry,
): Promise<void> {
  const event = await getEventById(eventId);
  const detectors = registry.getDetectorsFor(event.type);

  for (const detector of detectors) {
    try {
      const outcome = await detector.evaluate({ event });
      logger.info(
        { ruleId: detector.ruleId, eventId, status: outcome.status },
        'Detector evaluated',
      );

      if (outcome.status === 'finding') {
        await createAlertFromFinding(outcome.finding);
      }
    } catch (err) {
      logger.error({ err, ruleId: detector.ruleId, eventId }, 'Detector failed');
    }
  }
}
