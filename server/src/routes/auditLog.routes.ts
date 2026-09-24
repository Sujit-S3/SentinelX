import { Router } from 'express';
import * as auditLogController from '../controllers/auditLog.controller';
import { requireAuth } from '../middleware/requireAuth';
import { requireRole } from '../middleware/requireRole';
import { validate } from '../middleware/validate';
import { listAuditLogsSchema } from '../validators/auditLog.validators';

export const auditLogRouter = Router();

// Whole surface is ADMIN-only — audit logs are global administrative
// security records, not a resource ANALYST/VIEWER need or should be able
// to read. Same pattern as /api/users (Phase 3): requireAuth + a single
// requireRole('ADMIN') gate on the whole router, no per-route nuance
// needed since there is only one (read) operation.
auditLogRouter.use(requireAuth, requireRole('ADMIN'));

auditLogRouter.get('/', validate(listAuditLogsSchema), auditLogController.list);
