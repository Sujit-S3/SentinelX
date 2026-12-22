import { z } from 'zod';

/**
 * Shared shape across every dashboard endpoint. Both bounds are optional —
 * see services/dashboard.service.ts's `resolveDateRange` for how a missing
 * side is defaulted (last 24 hours) and for the *authoritative* maximum-
 * range check. That check deliberately does NOT live here: this validator
 * only sees exactly what the client sent, so it can enforce "startDate <=
 * endDate when both are given," but not "the range is too wide," which
 * also has to account for a range built from just one client-supplied
 * bound plus a resolved default — only the service, after resolving
 * defaults, can see the final range. Duplicating a partial max-range check
 * here would be a second, weaker copy of that same rule, not defense in
 * depth (same reasoning as auditLog.service.ts choosing not to duplicate
 * the route layer's RBAC check).
 *
 * The startDate<=endDate `.refine()` itself is repeated per schema below
 * rather than factored into a shared helper — matches every other
 * date-range validator in this codebase (securityEvent/alert/incident/
 * auditLog), none of which share one either.
 */
const dateTimeSchema = z.iso
  .datetime({ offset: true, error: 'must be an ISO 8601 date-time with an explicit UTC/offset' })
  .transform((value) => new Date(value));

const dateRangeShape = {
  startDate: dateTimeSchema.optional(),
  endDate: dateTimeSchema.optional(),
};

export const dashboardRangeQuerySchema = z.object(dateRangeShape).strict();
export const dashboardRangeSchema = z.object({
  query: dashboardRangeQuerySchema.refine(
    (q) => !q.startDate || !q.endDate || q.startDate <= q.endDate,
    {
      message: 'startDate must not be after endDate',
      path: ['startDate'],
    },
  ),
});

export const DASHBOARD_INTERVALS = ['hour', 'day'] as const;
export type DashboardInterval = (typeof DASHBOARD_INTERVALS)[number];

export const trendsQuerySchema = z
  .object({
    ...dateRangeShape,
    interval: z.enum(DASHBOARD_INTERVALS).optional(),
  })
  .strict();
export const trendsSchema = z.object({
  query: trendsQuerySchema.refine((q) => !q.startDate || !q.endDate || q.startDate <= q.endDate, {
    message: 'startDate must not be after endDate',
    path: ['startDate'],
  }),
});

export const timelineQuerySchema = z
  .object({
    ...dateRangeShape,
    // Same default/max convention as every other list endpoint in this
    // codebase (events/alerts/incidents/audit-logs) — see docs/architecture.md.
    limit: z.coerce.number().int().positive().max(100).default(50),
  })
  .strict();
export const timelineSchema = z.object({
  query: timelineQuerySchema.refine((q) => !q.startDate || !q.endDate || q.startDate <= q.endDate, {
    message: 'startDate must not be after endDate',
    path: ['startDate'],
  }),
});

export const topSourcesQuerySchema = z
  .object({
    ...dateRangeShape,
    limit: z.coerce.number().int().positive().max(50).default(10),
  })
  .strict();
export const topSourcesSchema = z.object({
  query: topSourcesQuerySchema.refine(
    (q) => !q.startDate || !q.endDate || q.startDate <= q.endDate,
    {
      message: 'startDate must not be after endDate',
      path: ['startDate'],
    },
  ),
});
