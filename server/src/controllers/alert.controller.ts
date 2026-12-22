import type { AlertSeverity, AlertStatus } from '@prisma/client';
import type { Request, Response } from 'express';
import * as alertService from '../services/alert.service';
import type { RequestContext } from '../types/auth';
import { asyncHandler } from '../utils/asyncHandler';
import { AuthenticationError, ValidationError } from '../utils/errors';

function getContext(req: Request): RequestContext {
  return {
    ipAddress: req.ip ?? 'unknown',
    userAgent: req.headers['user-agent'] ?? null,
  };
}

function requireActor(req: Request) {
  if (!req.user) throw new AuthenticationError('Authentication required');
  return req.user;
}

interface ListAlertsQuery {
  status?: AlertStatus;
  severity?: AlertSeverity;
  ruleId?: string;
  sourceIp?: string;
  assignedToId?: string;
  startDate?: Date;
  endDate?: Date;
  page: number;
  limit: number;
}

export const list = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, ...filters } = req.query as unknown as ListAlertsQuery;
  const result = await alertService.listAlerts(filters, page, limit);
  res.status(200).json({
    success: true,
    data: result.alerts,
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
  if (!id) throw new ValidationError('Alert id is required');
  const alert = await alertService.getAlertById(id);
  res.status(200).json({ success: true, data: { alert } });
});

export const changeStatus = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  if (!id) throw new ValidationError('Alert id is required');
  const actor = requireActor(req);
  const { status } = req.body as { status: AlertStatus };
  const alert = await alertService.changeAlertStatus(id, status, actor, getContext(req));
  res.status(200).json({ success: true, data: { alert } });
});

export const assign = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  if (!id) throw new ValidationError('Alert id is required');
  const actor = requireActor(req);
  const { userId } = req.body as { userId: string | null };
  const alert = await alertService.assignAlert(id, userId, actor, getContext(req));
  res.status(200).json({ success: true, data: { alert } });
});

export const promoteToIncident = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  if (!id) throw new ValidationError('Alert id is required');
  const actor = requireActor(req);
  const result = await alertService.promoteAlertToIncident(id, actor, getContext(req));
  res.status(result.incidentCreated ? 201 : 200).json({
    success: true,
    data: { incidentId: result.incidentId, incidentCreated: result.incidentCreated },
  });
});
