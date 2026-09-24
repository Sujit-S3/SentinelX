import { AlertSeverity, AlertStatus } from '@prisma/client';
import { z } from 'zod';

// z.nativeEnum against Prisma's own generated enums — same reasoning as
// securityEvent.validators.ts: the schema is the single source of truth,
// so a future new AlertStatus value can't silently drift out of sync here.

const dateTimeSchema = z
  .string()
  .datetime({ offset: true, message: 'must be an ISO 8601 date-time with an explicit UTC/offset' })
  .transform((value) => new Date(value));

/**
 * Strict allowlist of filterable/sortable fields — no arbitrary metadata
 * filtering (evidence stays detail-view-only, see alert.service.ts) and no
 * client-controlled sort (always createdAt DESC, matching Phase 4's
 * SecurityEvent search policy — see docs/architecture.md's Sorting policy).
 */
export const listAlertsQuerySchema = z.object({
  status: z.nativeEnum(AlertStatus).optional(),
  severity: z.nativeEnum(AlertSeverity).optional(),
  ruleId: z.string().min(1).max(100).optional(),
  sourceIp: z.string().ip('sourceIp must be a valid IPv4 or IPv6 address').optional(),
  assignedToId: z.string().uuid('assignedToId must be a valid UUID').optional(),
  startDate: dateTimeSchema.optional(),
  endDate: dateTimeSchema.optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(50),
});

export const listAlertsSchema = z.object({
  query: listAlertsQuerySchema.strict().refine((q) => !q.startDate || !q.endDate || q.startDate <= q.endDate, {
    message: 'startDate must not be after endDate',
    path: ['startDate'],
  }),
});

export const alertIdParamSchema = z.object({
  params: z.object({
    id: z.string().uuid('Invalid alert id'),
  }),
});

/** `{ status }` — nothing else. The controller/service layer, not this
 *  schema, decides whether the requested transition is *legal* from the
 *  alert's current status (see alert.service.ts's state machine) — this
 *  only validates that it's a real AlertStatus value. */
export const changeAlertStatusBodySchema = z
  .object({
    status: z.nativeEnum(AlertStatus),
  })
  .strict();

export const changeAlertStatusSchema = z.object({
  body: changeAlertStatusBodySchema,
  params: alertIdParamSchema.shape.params,
});

/**
 * `userId: null` is the explicit, documented unassignment representation
 * (see docs/architecture.md's "Alert Management & Incident Response") —
 * chosen over a separate DELETE-style endpoint or an "unassign" boolean
 * flag so there is exactly one endpoint and one small, self-describing
 * body shape for the whole "who is this assigned to" concern.
 */
export const assignAlertBodySchema = z
  .object({
    userId: z.string().uuid('userId must be a valid UUID').nullable(),
  })
  .strict();

export const assignAlertSchema = z.object({
  body: assignAlertBodySchema,
  params: alertIdParamSchema.shape.params,
});

export const promoteAlertSchema = z.object({
  params: alertIdParamSchema.shape.params,
});
