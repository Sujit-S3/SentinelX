import { Router } from 'express';
import * as userController from '../controllers/user.controller';
import { requireAuth } from '../middleware/requireAuth';
import { requireRole } from '../middleware/requireRole';
import { validate } from '../middleware/validate';
import { listUsersSchema, userIdParamSchema } from '../validators/user.validators';

export const userRouter = Router();

// Whole surface is admin-only for Phase 3 — see docs/architecture.md for
// why PATCH /:id/status etc. were deliberately not added yet.
userRouter.use(requireAuth, requireRole('ADMIN'));

userRouter.get('/', validate(listUsersSchema), userController.list);
userRouter.get('/:id', validate(userIdParamSchema), userController.getById);
