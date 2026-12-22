import { AlertSeverity, EventType } from '@prisma/client';
import { z } from 'zod';

// z.nativeEnum against Prisma's own generated enums, not a hand-copied
// list of string literals — the single source of truth is the schema, so
// this can't silently drift from it (e.g. a future new EventType is
// automatically accepted here with no separate edit required).

/**
 * 10KB, not the global 100kb request-body cap (app.ts): metadata is one
 * field within a small JSON body, and a generous-but-bounded limit here
 * stops someone using it as a blob store while still fitting realistic
 * forensic context (a handful of key/value pairs, maybe a small nested
 * object). Not a depth-limiter on top of this — a structure large/deep
 * enough to matter is also large in serialized bytes, so the byte bound
 * already covers it; a separate depth-walker would be more machinery than
 * this needs (see docs/architecture.md).
 */
const MAX_METADATA_BYTES = 10_000;

/**
 * Case-insensitive denylist on metadata's own top-level (and one level
 * nested) key names. This can't catch every way a secret could be smuggled
 * in under an innocuous key, but it's a real, cheap, documented backstop
 * against the obvious mistake (a caller literally naming a field
 * `password`/`token`/`authorization`/`cookie`) — see docs/architecture.md.
 */
const FORBIDDEN_METADATA_KEY_PATTERN =
  /^(password|passwordhash|token|accesstoken|refreshtoken|secret|apikey|authorization|cookie)$/i;

function findForbiddenKey(value: unknown, depth = 0): string | undefined {
  if (depth > 1 || typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_METADATA_KEY_PATTERN.test(key)) return key;
    const nestedHit = findForbiddenKey(nested, depth + 1);
    if (nestedHit) return nestedHit;
  }
  return undefined;
}

const metadataSchema = z
  .record(z.string(), z.unknown())
  .optional()
  .superRefine((value, ctx) => {
    if (value === undefined) return;
    const serialized = JSON.stringify(value);
    if (serialized.length > MAX_METADATA_BYTES) {
      ctx.addIssue({
        code: 'custom',
        message: `metadata must not exceed ${MAX_METADATA_BYTES} bytes when serialized`,
      });
    }
    const forbiddenKey = findForbiddenKey(value);
    if (forbiddenKey) {
      ctx.addIssue({
        code: 'custom',
        message: `metadata must not contain a "${forbiddenKey}" field`,
      });
    }
  });

/**
 * sourceIp is optional here on purpose: when omitted, the controller falls
 * back to the request's own (trust-proxy-unaware, so unspoofable via
 * X-Forwarded-For) address — see docs/architecture.md's Source IP policy.
 * When supplied, it must be a well-formed IPv4/IPv6 address describing the
 * *subject* of the event, not necessarily the caller's own address.
 *
 * There is deliberately no `severity` field here. `severity` is
 * SecurityEvent's AUTHORITATIVE classification — only trusted internal
 * callers (auth flows, the future detection engine) may set it, via
 * recordSecurityEvent, never through this public API. A manual caller may
 * optionally supply `sourceReportedSeverity` instead: a provisional,
 * clearly-non-authoritative claim, preserved for audit but never treated
 * as the real severity. Accepting `severity` here and silently ignoring
 * it would be worse than rejecting it outright — `.strict()` below
 * rejects it as an unrecognized field instead. See docs/architecture.md's
 * "Security Event Severity Trust Model".
 */
// Exported on its own (not just inline inside createEventSchema) so
// openapi/registry.ts can register the exact same schema object as the
// request-body shape, rather than a hand-maintained copy that could drift.
export const createEventBodySchema = z
  .object({
    type: z.enum(EventType),
    sourceReportedSeverity: z.enum(AlertSeverity).optional(),
    sourceIp: z
      .union([z.ipv4(), z.ipv6()], { error: 'sourceIp must be a valid IPv4 or IPv6 address' })
      .optional(),
    userId: z.uuid('userId must be a valid UUID').optional(),
    metadata: metadataSchema,
  })
  .strict();

export const createEventSchema = z.object({ body: createEventBodySchema });

const dateTimeSchema = z.iso
  .datetime({ offset: true, error: 'must be an ISO 8601 date-time with an explicit UTC/offset' })
  .transform((value) => new Date(value));

// Same reasoning as createEventBodySchema: exported pre-.refine() (the
// cross-field startDate<=endDate check isn't representable in OpenAPI's
// JSON-schema-based format anyway) so the registry can reference the real
// per-field validation rules directly.
export const listEventsQuerySchema = z.object({
  type: z.enum(EventType).optional(),
  // Filters the AUTHORITATIVE severity column only — never
  // sourceReportedSeverity, which isn't filterable at all (not requested,
  // and exposing it as a second filter would make this parameter's
  // meaning ambiguous). See docs/architecture.md's "Security Event
  // Severity Trust Model".
  severity: z.enum(AlertSeverity).optional(),
  sourceIp: z
    .union([z.ipv4(), z.ipv6()], { error: 'sourceIp must be a valid IPv4 or IPv6 address' })
    .optional(),
  userId: z.uuid('userId must be a valid UUID').optional(),
  startDate: dateTimeSchema.optional(),
  endDate: dateTimeSchema.optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(50),
});

export const listEventsSchema = z.object({
  query: listEventsQuerySchema
    .strict()
    .refine((q) => !q.startDate || !q.endDate || q.startDate <= q.endDate, {
      message: 'startDate must not be after endDate',
      path: ['startDate'],
    }),
});

export const eventIdParamSchema = z.object({
  params: z.object({
    id: z.uuid('Invalid event id'),
  }),
});
