import type { Request, Response } from 'express';
import { getUserById, listUsers } from '../services/user.service';
import { asyncHandler } from '../utils/asyncHandler';
import { ValidationError } from '../utils/errors';

export const list = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit } = req.query as unknown as { page: number; limit: number };
  const result = await listUsers(page, limit);
  res.status(200).json({
    success: true,
    data: result.users,
    pagination: {
      page: result.page,
      limit: result.limit,
      total: result.total,
      totalPages: result.totalPages,
    },
  });
});

export const getById = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  // Structurally guaranteed by the :id route pattern + userIdParamSchema,
  // but noUncheckedIndexedAccess means TS still sees string | undefined.
  if (!id) throw new ValidationError('User id is required');
  const user = await getUserById(id);
  res.status(200).json({ success: true, data: { user } });
});
