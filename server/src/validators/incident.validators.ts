import { AlertSeverity, IncidentStatus } from '@prisma/client';
import { z } from 'zod';

const dateTimeSchema = z
  .string()
  .datetime({ offset: true, message: 'must be an ISO 8601 date-time with an explicit UTC/offset' })
  .transform((value) => new Date(value));

export const listIncidentsQuerySchema = z.object({
  status: z.nativeEnum(IncidentStatus).optional(),
  assignedToId: z.string().uuid('assignedToId must be a valid UUID').optional(),
  createdById: z.string().uuid('createdById must be a valid UUID').optional(),
  startDate: dateTimeSchema.optional(),
  endDate: dateTimeSchema.optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(50),
});

export const listIncidentsSchema = z.object({
  query: listIncidentsQuerySchema
    .strict()
    .refine((q) => !q.startDate || !q.endDate || q.startDate <= q.endDate, {
      message: 'startDate must not be after endDate',
      path: ['startDate'],
    }),
});

export const incidentIdParamSchema = z.object({
  params: z.object({
    id: z.string().uuid('Invalid incident id'),
  }),
});

/**
 * Manual (non-promotion) incident creation. Deliberately does not accept
 * `assignedToId` here — assignment is its own endpoint with its own
 * user-existence/role/active checks (PATCH /:id/assign); keeping creation
 * minimal avoids duplicating that validation in two places. Severity is a
 * required, direct analyst judgment call for a manually-opened incident —
 * unlike SecurityEvent.severity there is no machine classification being
 * spoofed here (see docs/architecture.md).
 */
export const createIncidentBodySchema = z
  .object({
    title: z.string().trim().min(1, 'title is required').max(200),
    description: z.string().trim().min(1, 'description is required').max(5000),
    severity: z.nativeEnum(AlertSeverity),
  })
  .strict();

export const createIncidentSchema = z.object({ body: createIncidentBodySchema });

export const changeIncidentStatusBodySchema = z
  .object({
    status: z.nativeEnum(IncidentStatus),
  })
  .strict();

export const changeIncidentStatusSchema = z.object({
  body: changeIncidentStatusBodySchema,
  params: incidentIdParamSchema.shape.params,
});

/** Same `userId: null` = unassign representation as alerts — see
 *  alert.validators.ts's assignAlertBodySchema. */
export const assignIncidentBodySchema = z
  .object({
    userId: z.string().uuid('userId must be a valid UUID').nullable(),
  })
  .strict();

export const assignIncidentSchema = z.object({
  body: assignIncidentBodySchema,
  params: incidentIdParamSchema.shape.params,
});

/**
 * `content` only. `.trim()` normalizes, then `.min(1)` (applied *after*
 * trimming) is what rejects whitespace-only input — a string of only
 * spaces trims down to empty and fails the length check. authorId,
 * createdAt, and id are never accepted from the client — `.strict()`
 * rejects them outright rather than silently ignoring them (same policy
 * as SecurityEvent's severity trust boundary).
 */
export const createIncidentNoteBodySchema = z
  .object({
    content: z.string().trim().min(1, 'content is required').max(10_000),
  })
  .strict();

export const createIncidentNoteSchema = z.object({
  body: createIncidentNoteBodySchema,
  params: incidentIdParamSchema.shape.params,
});
