import { z } from 'zod';
import { AuditAction } from '../services/audit.service';

// Derived from the existing AuditAction constants, not a hand-copied list
// — a future new action is automatically accepted here with no separate
// edit required, and this can never invent a string AuditAction doesn't
// already define. AuditLog.action is a plain `String` column (a Phase 3
// design choice this remediation doesn't revisit), so this is a runtime
// z.enum check, not z.nativeEnum against a Prisma enum.
const AUDIT_ACTION_VALUES = Object.values(AuditAction) as [string, ...string[]];

const dateTimeSchema = z
  .string()
  .datetime({ offset: true, message: 'must be an ISO 8601 date-time with an explicit UTC/offset' })
  .transform((value) => new Date(value));

/**
 * Strict allowlist of filterable fields — no arbitrary metadata filtering,
 * no client-controlled sort (always createdAt DESC), matching every other
 * search endpoint in this codebase. `resourceType` is validated as a
 * bounded string, not an enum: unlike `action`, there is no existing
 * shared constant for it anywhere in the codebase to derive one from
 * (every call site writes the literal directly — 'User', 'Alert',
 * 'Incident', ...), and introducing one would mean touching the audit
 * *write* paths, which this remediation deliberately does not do.
 */
export const listAuditLogsQuerySchema = z.object({
  action: z.enum(AUDIT_ACTION_VALUES).optional(),
  resourceType: z.string().trim().min(1).max(100).optional(),
  resourceId: z.string().uuid('resourceId must be a valid UUID').optional(),
  actorId: z.string().uuid('actorId must be a valid UUID').optional(),
  startDate: dateTimeSchema.optional(),
  endDate: dateTimeSchema.optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(50),
});

export const listAuditLogsSchema = z.object({
  query: listAuditLogsQuerySchema
    .strict()
    .refine((q) => !q.startDate || !q.endDate || q.startDate <= q.endDate, {
      message: 'startDate must not be after endDate',
      path: ['startDate'],
    }),
});
