import type { Request, Response } from 'express';
import { listAuditLogs } from '../services/auditLog.service';
import { asyncHandler } from '../utils/asyncHandler';

interface ListAuditLogsQuery {
  action?: string;
  resourceType?: string;
  resourceId?: string;
  actorId?: string;
  startDate?: Date;
  endDate?: Date;
  page: number;
  limit: number;
}

export const list = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, ...filters } = req.query as unknown as ListAuditLogsQuery;
  const result = await listAuditLogs(filters, page, limit);
  res.status(200).json({
    success: true,
    data: result.logs,
    pagination: {
      page: result.page,
      limit: result.limit,
      total: result.total,
      totalPages: result.totalPages,
    },
  });
});
