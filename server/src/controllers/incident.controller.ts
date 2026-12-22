import type { AlertSeverity, IncidentStatus } from '@prisma/client';
import type { Request, Response } from 'express';
import * as incidentService from '../services/incident.service';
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

export const create = asyncHandler(async (req: Request, res: Response) => {
  const actor = requireActor(req);
  const body = req.body as { title: string; description: string; severity: AlertSeverity };
  const incident = await incidentService.createIncident(body, actor, getContext(req));
  res.status(201).json({ success: true, data: { incident } });
});

interface ListIncidentsQuery {
  status?: IncidentStatus;
  assignedToId?: string;
  createdById?: string;
  startDate?: Date;
  endDate?: Date;
  page: number;
  limit: number;
}

export const list = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, ...filters } = req.query as unknown as ListIncidentsQuery;
  const result = await incidentService.listIncidents(filters, page, limit);
  res.status(200).json({
    success: true,
    data: result.incidents,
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
  if (!id) throw new ValidationError('Incident id is required');
  const incident = await incidentService.getIncidentById(id);
  res.status(200).json({ success: true, data: { incident } });
});

export const changeStatus = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  if (!id) throw new ValidationError('Incident id is required');
  const actor = requireActor(req);
  const { status } = req.body as { status: IncidentStatus };
  const incident = await incidentService.changeIncidentStatus(id, status, actor, getContext(req));
  res.status(200).json({ success: true, data: { incident } });
});

export const assign = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  if (!id) throw new ValidationError('Incident id is required');
  const actor = requireActor(req);
  const { userId } = req.body as { userId: string | null };
  const incident = await incidentService.assignIncident(id, userId, actor, getContext(req));
  res.status(200).json({ success: true, data: { incident } });
});

export const addNote = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  if (!id) throw new ValidationError('Incident id is required');
  const actor = requireActor(req);
  const { content } = req.body as { content: string };
  const note = await incidentService.addIncidentNote(id, content, actor, getContext(req));
  res.status(201).json({ success: true, data: { note } });
});
