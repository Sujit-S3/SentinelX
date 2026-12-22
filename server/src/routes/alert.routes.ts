import { Router } from 'express';
import * as alertController from '../controllers/alert.controller';
import { requireAuth } from '../middleware/requireAuth';
import { requireRole } from '../middleware/requireRole';
import { validate } from '../middleware/validate';
import {
  alertIdParamSchema,
  assignAlertSchema,
  changeAlertStatusSchema,
  listAlertsSchema,
  promoteAlertSchema,
} from '../validators/alert.validators';

export const alertRouter = Router();

// Whole surface requires authentication; read (search + detail) is open to
// all three roles, every management action (status/assign/promote) is
// ADMIN/ANALYST only — VIEWER is strictly read-only. See the authorization
// matrix in docs/architecture.md's "Alert Management & Incident Response".
alertRouter.use(requireAuth);

alertRouter.get(
  '/',
  requireRole('ADMIN', 'ANALYST', 'VIEWER'),
  validate(listAlertsSchema),
  alertController.list,
);

alertRouter.get(
  '/:id',
  requireRole('ADMIN', 'ANALYST', 'VIEWER'),
  validate(alertIdParamSchema),
  alertController.getById,
);

alertRouter.patch(
  '/:id/status',
  requireRole('ADMIN', 'ANALYST'),
  validate(changeAlertStatusSchema),
  alertController.changeStatus,
);

alertRouter.patch(
  '/:id/assign',
  requireRole('ADMIN', 'ANALYST'),
  validate(assignAlertSchema),
  alertController.assign,
);

alertRouter.post(
  '/:id/promote-to-incident',
  requireRole('ADMIN', 'ANALYST'),
  validate(promoteAlertSchema),
  alertController.promoteToIncident,
);
