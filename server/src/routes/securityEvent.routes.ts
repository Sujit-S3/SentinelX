import { Router } from 'express';
import * as securityEventController from '../controllers/securityEvent.controller';
import { config } from '../config';
import { createRateLimiter } from '../middleware/rateLimiter';
import { requireAuth } from '../middleware/requireAuth';
import { requireRole } from '../middleware/requireRole';
import { validate } from '../middleware/validate';
import {
  createEventSchema,
  eventIdParamSchema,
  listEventsSchema,
} from '../validators/securityEvent.validators';

export const securityEventRouter = Router();

const ingestLimiter = createRateLimiter({
  windowSeconds: config.events.rateLimit.windowSeconds,
  max: config.events.rateLimit.ingestMaxPerIp,
  keyPrefix: 'rl:events:ingest:ip',
});

// Whole surface requires authentication; read (search + single event) is
// open to all three roles, create is ADMIN/ANALYST only — see the
// authorization matrix in docs/architecture.md.
securityEventRouter.use(requireAuth);

securityEventRouter.post(
  '/',
  ingestLimiter,
  requireRole('ADMIN', 'ANALYST'),
  validate(createEventSchema),
  securityEventController.create,
);

securityEventRouter.get(
  '/',
  requireRole('ADMIN', 'ANALYST', 'VIEWER'),
  validate(listEventsSchema),
  securityEventController.list,
);

securityEventRouter.get(
  '/:id',
  requireRole('ADMIN', 'ANALYST', 'VIEWER'),
  validate(eventIdParamSchema),
  securityEventController.getById,
);
