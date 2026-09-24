import { anomalyDetector } from './detectors/anomaly.detector';
import { bruteForceLoginDetector } from './detectors/bruteForce.detector';
import { domainReputationDetector } from './detectors/domainReputation.detector';
import { impossibleTravelDetector } from './detectors/impossibleTravel.detector';
import { ipReputationDetector } from './detectors/ipReputation.detector';
import { suspiciousLoginDetector } from './detectors/suspiciousLogin.detector';
import { DetectorRegistry } from './registry';

/** The registry used by the running application (see detection/
 *  orchestrator.ts). Tests that need isolation construct their own
 *  `new DetectorRegistry()` rather than importing this singleton. */
export const defaultRegistry = new DetectorRegistry();

defaultRegistry.register(bruteForceLoginDetector);
defaultRegistry.register(suspiciousLoginDetector);
defaultRegistry.register(impossibleTravelDetector);
defaultRegistry.register(ipReputationDetector);
defaultRegistry.register(domainReputationDetector);
defaultRegistry.register(anomalyDetector);
