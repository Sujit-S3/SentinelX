import type { AlertSeverity, EventType, Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import * as securityEventService from '../services/securityEvent.service';
import { asyncHandler } from '../utils/asyncHandler';
import { ValidationError } from '../utils/errors';

interface CreateEventBody {
  type: EventType;
  /** Provisional only — see securityEvent.service.ts's createEvent for
   *  the full severity trust-boundary note. Never becomes authoritative. */
  sourceReportedSeverity?: AlertSeverity;
  sourceIp?: string;
  userId?: string;
  metadata?: Prisma.InputJsonObject;
}

/**
 * sourceIp: client-supplied when present (it names the *subject* of the
 * event, e.g. an IP an analyst observed elsewhere — see
 * docs/architecture.md's ingestion policy), falling back to the request's
 * own address otherwise. req.ip reflects the direct TCP peer (Express's
 * `trust proxy` is not enabled anywhere in this app), so it isn't
 * spoofable via a client-supplied X-Forwarded-For header.
 */
export const create = asyncHandler(async (req: Request, res: Response) => {
  const body = req.body as CreateEventBody;
  const sourceIp = body.sourceIp ?? req.ip ?? 'unknown';

  const event = await securityEventService.createEvent({
    type: body.type,
    sourceReportedSeverity: body.sourceReportedSeverity,
    sourceIp,
    userId: body.userId,
    userAgent: req.headers['user-agent'] ?? null,
    metadata: body.metadata,
  });

  res.status(201).json({ success: true, data: { event } });
});

interface ListEventsQuery {
  type?: EventType;
  severity?: AlertSeverity;
  sourceIp?: string;
  userId?: string;
  startDate?: Date;
  endDate?: Date;
  page: number;
  limit: number;
}

export const list = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit, ...filters } = req.query as unknown as ListEventsQuery;
  const result = await securityEventService.listEvents(filters, page, limit);

  res.status(200).json({
    success: true,
    data: result.events,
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
  if (!id) throw new ValidationError('Event id is required');
  const event = await securityEventService.getEventById(id);
  res.status(200).json({ success: true, data: { event } });
});
