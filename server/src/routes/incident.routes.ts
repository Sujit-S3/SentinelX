import { Router } from 'express';
import * as incidentController from '../controllers/incident.controller';
import { requireAuth } from '../middleware/requireAuth';
import { requireRole } from '../middleware/requireRole';
import { validate } from '../middleware/validate';
import {
  assignIncidentSchema,
  changeIncidentStatusSchema,
  createIncidentNoteSchema,
  createIncidentSchema,
  incidentIdParamSchema,
  listIncidentsSchema,
} from '../validators/incident.validators';

export const incidentRouter = Router();

// Same baseline as alerts: authenticated for the whole surface, read open
// to all three roles, every management action ADMIN/ANALYST only. The one
// exception (reopening a CLOSED incident requires ADMIN specifically) is
// enforced in the service layer, not here — see incident.service.ts's
// changeIncidentStatus and docs/architecture.md.
incidentRouter.use(requireAuth);

incidentRouter.get(
  '/',
  requireRole('ADMIN', 'ANALYST', 'VIEWER'),
  validate(listIncidentsSchema),
  incidentController.list,
);

incidentRouter.get(
  '/:id',
  requireRole('ADMIN', 'ANALYST', 'VIEWER'),
  validate(incidentIdParamSchema),
  incidentController.getById,
);

incidentRouter.post(
  '/',
  requireRole('ADMIN', 'ANALYST'),
  validate(createIncidentSchema),
  incidentController.create,
);

incidentRouter.patch(
  '/:id/status',
  requireRole('ADMIN', 'ANALYST'),
  validate(changeIncidentStatusSchema),
  incidentController.changeStatus,
);

incidentRouter.patch(
  '/:id/assign',
  requireRole('ADMIN', 'ANALYST'),
  validate(assignIncidentSchema),
  incidentController.assign,
);

incidentRouter.post(
  '/:id/notes',
  requireRole('ADMIN', 'ANALYST'),
  validate(createIncidentNoteSchema),
  incidentController.addNote,
);
