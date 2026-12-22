import {
  extendZodWithOpenApi,
  OpenApiGeneratorV3,
  OpenAPIRegistry,
} from '@asteasolutions/zod-to-openapi';
import { AlertSeverity, AlertStatus, IncidentStatus, Role } from '@prisma/client';
import { z } from 'zod';
import {
  alertIdParamSchema,
  assignAlertBodySchema,
  changeAlertStatusBodySchema,
  listAlertsQuerySchema,
} from '../validators/alert.validators';
import { listAuditLogsQuerySchema } from '../validators/auditLog.validators';
import { loginSchema, registerSchema } from '../validators/auth.validators';
import {
  dashboardRangeQuerySchema,
  timelineQuerySchema,
  topSourcesQuerySchema,
  trendsQuerySchema,
} from '../validators/dashboard.validators';
import { listUsersSchema, userIdParamSchema } from '../validators/user.validators';
import {
  assignIncidentBodySchema,
  changeIncidentStatusBodySchema,
  createIncidentBodySchema,
  createIncidentNoteBodySchema,
  incidentIdParamSchema,
  listIncidentsQuerySchema,
} from '../validators/incident.validators';
import {
  createEventBodySchema,
  eventIdParamSchema,
  listEventsQuerySchema,
} from '../validators/securityEvent.validators';

extendZodWithOpenApi(z);

/**
 * Full OpenAPI registry for SentinelX's REST surface: Auth & Users, Security
 * Events, Alerts, Incidents, Audit Logs, and Dashboard aggregation. Every
 * schema referenced below is imported directly from the same `validators/*`
 * objects Zod uses to actually validate requests — so this document can't
 * silently drift from the real implementation the way a hand-written spec
 * could. `/health*` is the one deliberate exclusion: infrastructure/liveness
 * probes, not a versioned API resource (see generateOpenApiDocument below).
 */
const registry = new OpenAPIRegistry();

registry.registerComponent('securitySchemes', 'bearerAuth', {
  type: 'http',
  scheme: 'bearer',
  bearerFormat: 'JWT',
});

// The refresh token never appears in a JSON body/header — only as this
// httpOnly, sameSite=strict, path-scoped cookie (see utils/refreshCookie.ts).
registry.registerComponent('securitySchemes', 'cookieAuth', {
  type: 'apiKey',
  in: 'cookie',
  name: 'refreshToken',
});

const errorEnvelopeSchema = registry.register(
  'ErrorEnvelope',
  z.object({
    success: z.literal(false),
    error: z.object({
      code: z.string().openapi({ example: 'VALIDATION_ERROR' }),
      message: z.string(),
      requestId: z.uuid().optional(),
    }),
  }),
);

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: errorEnvelopeSchema } },
  };
}

const commonErrorResponses = {
  401: errorResponse('Authentication required — missing or invalid access token.'),
  403: errorResponse('Authenticated, but the role does not have permission for this operation.'),
  429: errorResponse('Rate limit exceeded. A Retry-After header indicates when to try again.'),
  500: errorResponse('Unexpected server error. Never includes stack traces or internal detail.'),
};

// ---------------------------------------------------------------------------
// Auth & Users (Phase 3, documented in Phase 8's contract-hardening pass —
// implemented since Phase 3, but deliberately not registered here until
// now). Response codes below are hand-composed per route rather than a
// blanket `...commonErrorResponses` spread: register/login/refresh/logout
// have no `requireAuth`/`requireRole` in their middleware chain at all, so
// documenting a generic 401 "missing access token" or a 403 there would
// describe a response the route can't actually produce (see docs/api.md's
// note on this). `/me` and `/api/users*` do have requireAuth (and
// requireRole for users), so 401/403 are genuine there.
// ---------------------------------------------------------------------------

const userSchema = registry.register(
  'User',
  z
    .object({
      id: z.uuid(),
      email: z.string(),
      name: z.string(),
      role: z.enum(Role),
      isActive: z.boolean(),
      createdAt: z.iso.datetime(),
      lastLoginAt: z.iso.datetime().nullable(),
    })
    .openapi({
      description: 'Never includes passwordHash — the only shape a User is ever returned in.',
    }),
);

const authTag = 'Auth';
const usersTag = 'Users';

registry.registerPath({
  method: 'post',
  path: '/api/auth/register',
  summary: 'Register a new account',
  description:
    'Public, no authentication. Always creates a VIEWER — there is no client-controlled role ' +
    'at registration; ADMIN/ANALYST accounts must be created out-of-band (no self-service ' +
    'privilege escalation path exists). Rate-limited by source IP.',
  tags: [authTag],
  request: { body: { content: { 'application/json': { schema: registerSchema.shape.body } } } },
  responses: {
    201: {
      description: 'Account created.',
      content: {
        'application/json': {
          schema: z.object({ success: z.literal(true), data: z.object({ user: userSchema }) }),
        },
      },
    },
    400: errorResponse(
      'Invalid email, password under 12 or over 128 characters, missing name, or an unknown field.',
    ),
    409: errorResponse('An account with this email already exists.'),
    429: errorResponse('Too many registration attempts from this IP.'),
    500: commonErrorResponses[500],
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/auth/login',
  summary: 'Log in',
  description:
    'Public, no authentication required to call it. Always returns the same generic ' +
    '"Invalid email or password" message and (as close to) the same latency whether the ' +
    "account doesn't exist, the password is wrong, or the account is locked/inactive — a " +
    "dummy Argon2 verification runs on every rejection path specifically so timing can't leak " +
    'which case occurred. Rate-limited by source IP *and* by the submitted email independently ' +
    "(varying only one doesn't bypass the other). On success, the access token is returned in " +
    'the JSON body and the refresh token is set as an httpOnly/sameSite=strict cookie scoped to ' +
    '/api/auth/refresh — never in the JSON response.',
  tags: [authTag],
  request: { body: { content: { 'application/json': { schema: loginSchema.shape.body } } } },
  responses: {
    200: {
      description: 'Authenticated.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: z.object({ accessToken: z.string(), user: userSchema }),
          }),
        },
      },
    },
    400: errorResponse('Missing email/password or an unknown field.'),
    401: errorResponse(
      'Invalid email or password — deliberately generic; never reveals which is wrong or why.',
    ),
    429: errorResponse('Too many attempts for this source IP or this email address.'),
    500: commonErrorResponses[500],
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/auth/refresh',
  summary: 'Rotate the access/refresh token pair',
  description:
    'Authenticated via the httpOnly refresh cookie only — no bearer token, no request body. ' +
    'The presented refresh token is single-use: a successful call revokes it and issues a new ' +
    "rotated pair (both returned the same way login's are). Presenting a token that was already " +
    'rotated away is treated as reuse/compromise of that session chain: the entire chain is ' +
    'revoked and a security event is raised, not just rejected. Rate-limited by source IP.',
  tags: [authTag],
  security: [{ cookieAuth: [] }],
  responses: {
    200: {
      description: 'New token pair issued.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: z.object({ accessToken: z.string() }),
          }),
        },
      },
    },
    401: errorResponse(
      'Missing, invalid, expired, already-used, or already-rotated-away refresh token — always the same generic message.',
    ),
    429: errorResponse('Too many refresh attempts from this IP.'),
    500: commonErrorResponses[500],
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/auth/logout',
  summary: 'Log out',
  description:
    'Authenticated via the httpOnly refresh cookie, but safe to call without one — revoking an ' +
    'already-missing/invalid/already-revoked token is a no-op, not an error, so this endpoint is ' +
    'idempotent and always returns 200. Clears the refresh cookie either way. Not rate-limited: ' +
    'repeated logout has no meaningful attack value.',
  tags: [authTag],
  security: [{ cookieAuth: [] }],
  responses: {
    200: {
      description: 'Logged out (or already was).',
      content: {
        'application/json': {
          schema: z.object({ success: z.literal(true), data: z.null() }),
        },
      },
    },
    500: commonErrorResponses[500],
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/auth/me',
  summary: 'Get the current authenticated user',
  description: 'Any authenticated role. No role restriction beyond being logged in.',
  tags: [authTag],
  security: [{ bearerAuth: [] }],
  responses: {
    200: {
      description: 'The current user.',
      content: {
        'application/json': {
          schema: z.object({ success: z.literal(true), data: z.object({ user: userSchema }) }),
        },
      },
    },
    401: commonErrorResponses[401],
    500: commonErrorResponses[500],
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/users',
  summary: 'List users',
  description: 'ADMIN only. Bounded offset pagination (default limit 20, max 100).',
  tags: [usersTag],
  security: [{ bearerAuth: [] }],
  request: { query: listUsersSchema.shape.query },
  responses: {
    200: {
      description: "Users, in the database's default order.",
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: z.array(userSchema),
            pagination: z.object({
              page: z.number().int(),
              limit: z.number().int(),
              total: z.number().int(),
              totalPages: z.number().int(),
            }),
          }),
        },
      },
    },
    400: errorResponse('Invalid page/limit or an unknown field.'),
    401: commonErrorResponses[401],
    403: commonErrorResponses[403],
    500: commonErrorResponses[500],
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/users/{id}',
  summary: 'Get a single user',
  description: 'ADMIN only.',
  tags: [usersTag],
  security: [{ bearerAuth: [] }],
  request: { params: userIdParamSchema.shape.params },
  responses: {
    200: {
      description: 'The user.',
      content: {
        'application/json': {
          schema: z.object({ success: z.literal(true), data: z.object({ user: userSchema }) }),
        },
      },
    },
    400: errorResponse('id is not a valid UUID.'),
    401: commonErrorResponses[401],
    403: commonErrorResponses[403],
    404: errorResponse('No user exists with that id.'),
    500: commonErrorResponses[500],
  },
});

const securityEventSchema = registry.register(
  'SecurityEvent',
  z.object({
    id: z.uuid(),
    type: createEventBodySchema.shape.type,
    severity: z.enum(AlertSeverity).openapi({
      description:
        "Authoritative classification. Set only by trusted internal callers — never influenced by this API's request body.",
    }),
    sourceReportedSeverity: createEventBodySchema.shape.sourceReportedSeverity.nullable().openapi({
      description:
        'Provisional, non-authoritative: what the ingesting caller optionally claimed. Never used as the real severity.',
    }),
    sourceIp: z.string(),
    userId: z.uuid().nullable(),
    metadata: z.record(z.string(), z.unknown()),
    userAgent: z.string().nullable(),
    geoCountry: z.string().nullable(),
    geoCity: z.string().nullable(),
    createdAt: z.iso.datetime(),
  }),
);

registry.registerPath({
  method: 'post',
  path: '/api/events',
  summary: 'Ingest a security event',
  description:
    "Authenticated ADMIN/ANALYST clients only (see docs/architecture.md's authorization " +
    'matrix). userId, if supplied, names who the event is *about*, not the caller — it is ' +
    "verified to reference a real user. sourceIp, if omitted, falls back to the request's " +
    'own address. Rate-limited per source IP, independently of login-failure tracking. ' +
    "The created event's authoritative `severity` is always LOW (unclassified) — this " +
    'endpoint cannot set it, regardless of caller role. `sourceReportedSeverity`, if ' +
    "supplied, is stored as the caller's provisional, non-authoritative claim only; see " +
    'docs/architecture.md\'s "Security Event Severity Trust Model".',
  tags: ['Security Events'],
  security: [{ bearerAuth: [] }],
  request: {
    body: { content: { 'application/json': { schema: createEventBodySchema } } },
  },
  responses: {
    201: {
      description: 'Event created.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: z.object({ event: securityEventSchema }),
          }),
        },
      },
    },
    400: errorResponse(
      'Validation error (invalid enum, malformed sourceIp/userId, oversized or forbidden metadata, or an unknown field).',
    ),
    ...commonErrorResponses,
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/events',
  summary: 'Search security events',
  description:
    'Authenticated ADMIN, ANALYST, or VIEWER. Bounded offset pagination (default limit 50, ' +
    'max 100); results are always ordered createdAt DESC — there is no client-controlled sort. ' +
    'The `severity` filter matches the authoritative severity column only — it is never ' +
    'matched against a source-reported/provisional value.',
  tags: ['Security Events'],
  security: [{ bearerAuth: [] }],
  request: {
    query: listEventsQuerySchema,
  },
  responses: {
    200: {
      description: 'Matching events, newest first.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: z.array(securityEventSchema),
            pagination: z.object({
              page: z.number().int(),
              limit: z.number().int(),
              total: z.number().int(),
              totalPages: z.number().int(),
            }),
          }),
        },
      },
    },
    400: errorResponse('Invalid filter/pagination value, or startDate after endDate.'),
    ...commonErrorResponses,
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/events/{id}',
  summary: 'Get a single security event',
  description: 'Authenticated ADMIN, ANALYST, or VIEWER.',
  tags: ['Security Events'],
  security: [{ bearerAuth: [] }],
  request: {
    params: eventIdParamSchema.shape.params,
  },
  responses: {
    200: {
      description: 'The event.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: z.object({ event: securityEventSchema }),
          }),
        },
      },
    },
    400: errorResponse('id is not a valid UUID.'),
    404: errorResponse('No event exists with that id.'),
    ...commonErrorResponses,
  },
});

// ---------------------------------------------------------------------------
// Alerts & Incidents (Phase 6 — Alert Management & Incident Response)
// ---------------------------------------------------------------------------

const personSummarySchema = registry.register(
  'PersonSummary',
  z.object({ id: z.uuid(), name: z.string(), email: z.string() }).openapi({
    description: 'A minimal, safe reference to a User — never role, isActive, or any other field.',
  }),
);

const alertSchema = registry.register(
  'Alert',
  z.object({
    id: z.uuid(),
    title: z.string(),
    description: z.string(),
    severity: z.enum(AlertSeverity),
    status: z.enum(AlertStatus),
    ruleId: z.string(),
    sourceIp: z.string().nullable(),
    assignedTo: personSummarySchema.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    resolvedAt: z.iso.datetime().nullable(),
  }),
);

const alertDetailSchema = registry.register(
  'AlertDetail',
  alertSchema.extend({
    metadata: z.record(z.string(), z.unknown()).openapi({
      description:
        "Structured, detector-specific evidence — see docs/architecture.md's Detection Engine Architecture.",
    }),
    events: z.array(securityEventSchema),
    incident: z
      .object({ id: z.uuid(), title: z.string(), status: z.enum(IncidentStatus) })
      .nullable(),
  }),
);

const incidentSchema = registry.register(
  'Incident',
  z.object({
    id: z.uuid(),
    title: z.string(),
    description: z.string(),
    severity: z.enum(AlertSeverity),
    status: z.enum(IncidentStatus),
    createdBy: personSummarySchema,
    assignedTo: personSummarySchema.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    resolvedAt: z.iso.datetime().nullable(),
  }),
);

const incidentNoteSchema = registry.register(
  'IncidentNote',
  z.object({
    id: z.uuid(),
    incidentId: z.uuid(),
    author: personSummarySchema,
    content: z.string(),
    createdAt: z.iso.datetime(),
  }),
);

const incidentDetailSchema = registry.register(
  'IncidentDetail',
  incidentSchema.extend({
    alerts: z.array(
      z.object({
        id: z.uuid(),
        title: z.string(),
        severity: z.enum(AlertSeverity),
        status: z.enum(AlertStatus),
        ruleId: z.string(),
        createdAt: z.iso.datetime(),
        events: z.array(securityEventSchema),
      }),
    ),
    notes: z
      .array(incidentNoteSchema)
      .openapi({ description: 'Oldest first — a chronological investigation timeline.' }),
  }),
);

const transitionErrorResponse = errorResponse(
  "The requested status is not a legal transition from the resource's current status (INVALID_STATE_TRANSITION), or it was changed by another request in the meantime (CONFLICT).",
);

const alertsTag = 'Alerts';
const incidentsTag = 'Incidents';

registry.registerPath({
  method: 'get',
  path: '/api/alerts',
  summary: 'Search alerts',
  description:
    'Authenticated ADMIN, ANALYST, or VIEWER. Bounded offset pagination (default limit 50, max ' +
    '100); results are always ordered createdAt DESC. No arbitrary metadata filtering — evidence ' +
    'is only returned from the detail endpoint.',
  tags: [alertsTag],
  security: [{ bearerAuth: [] }],
  request: { query: listAlertsQuerySchema },
  responses: {
    200: {
      description: 'Matching alerts, newest first.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: z.array(alertSchema),
            pagination: z.object({
              page: z.number().int(),
              limit: z.number().int(),
              total: z.number().int(),
              totalPages: z.number().int(),
            }),
          }),
        },
      },
    },
    400: errorResponse('Invalid filter/pagination value, or startDate after endDate.'),
    ...commonErrorResponses,
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/alerts/{id}',
  summary: 'Get a single alert',
  description:
    'Authenticated ADMIN, ANALYST, or VIEWER. Includes the triggering SecurityEvents and the ' +
    'associated Incident, if the alert has been promoted.',
  tags: [alertsTag],
  security: [{ bearerAuth: [] }],
  request: { params: alertIdParamSchema.shape.params },
  responses: {
    200: {
      description: 'The alert.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: z.object({ alert: alertDetailSchema }),
          }),
        },
      },
    },
    400: errorResponse('id is not a valid UUID.'),
    404: errorResponse('No alert exists with that id.'),
    ...commonErrorResponses,
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/alerts/{id}/status',
  summary: "Change an alert's status",
  description:
    'ADMIN or ANALYST only. Legal transitions: OPEN <-> ACKNOWLEDGED, OPEN/ACKNOWLEDGED -> ' +
    'RESOLVED or FALSE_POSITIVE. RESOLVED and FALSE_POSITIVE are terminal. Concurrency-safe: a ' +
    'conditional update rejects with 409 if another request changed the status first, rather than ' +
    'silently overwriting it.',
  tags: [alertsTag],
  security: [{ bearerAuth: [] }],
  request: {
    params: alertIdParamSchema.shape.params,
    body: { content: { 'application/json': { schema: changeAlertStatusBodySchema } } },
  },
  responses: {
    200: {
      description: 'Updated alert.',
      content: {
        'application/json': {
          schema: z.object({ success: z.literal(true), data: z.object({ alert: alertSchema }) }),
        },
      },
    },
    400: errorResponse('Invalid status value or unknown field.'),
    404: errorResponse('No alert exists with that id.'),
    409: transitionErrorResponse,
    ...commonErrorResponses,
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/alerts/{id}/assign',
  summary: 'Assign or unassign an alert',
  description:
    'ADMIN or ANALYST only. `userId: null` unassigns. A non-null target must reference an ' +
    'existing, active, non-VIEWER user — verified server-side, never trusted from the client.',
  tags: [alertsTag],
  security: [{ bearerAuth: [] }],
  request: {
    params: alertIdParamSchema.shape.params,
    body: { content: { 'application/json': { schema: assignAlertBodySchema } } },
  },
  responses: {
    200: {
      description: 'Updated alert.',
      content: {
        'application/json': {
          schema: z.object({ success: z.literal(true), data: z.object({ alert: alertSchema }) }),
        },
      },
    },
    400: errorResponse('userId does not reference an existing, active, non-VIEWER user.'),
    404: errorResponse('No alert exists with that id.'),
    ...commonErrorResponses,
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/alerts/{id}/promote-to-incident',
  summary: 'Promote an alert to an incident',
  description:
    'ADMIN or ANALYST only. Idempotent: an already-promoted alert returns its existing incident ' +
    '(200) rather than creating a duplicate; a first promotion creates a new one (201). Race-safe ' +
    'under concurrent promotion requests for the same alert (database constraint, not just an ' +
    'application-level check). Rejected for an alert already RESOLVED or FALSE_POSITIVE. An OPEN ' +
    'alert is auto-acknowledged on successful promotion.',
  tags: [alertsTag],
  security: [{ bearerAuth: [] }],
  request: { params: alertIdParamSchema.shape.params },
  responses: {
    200: {
      description: 'Alert was already promoted — the existing incident is returned.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: z.object({ incidentId: z.uuid(), incidentCreated: z.literal(false) }),
          }),
        },
      },
    },
    201: {
      description: 'A new incident was created from this alert.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: z.object({ incidentId: z.uuid(), incidentCreated: z.literal(true) }),
          }),
        },
      },
    },
    400: errorResponse('id is not a valid UUID.'),
    404: errorResponse('No alert exists with that id.'),
    409: errorResponse('The alert is already RESOLVED or FALSE_POSITIVE and cannot be promoted.'),
    ...commonErrorResponses,
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/incidents',
  summary: 'Search incidents',
  description:
    'Authenticated ADMIN, ANALYST, or VIEWER. Bounded offset pagination (default limit 50, max ' +
    '100); results are always ordered createdAt DESC.',
  tags: [incidentsTag],
  security: [{ bearerAuth: [] }],
  request: { query: listIncidentsQuerySchema },
  responses: {
    200: {
      description: 'Matching incidents, newest first.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: z.array(incidentSchema),
            pagination: z.object({
              page: z.number().int(),
              limit: z.number().int(),
              total: z.number().int(),
              totalPages: z.number().int(),
            }),
          }),
        },
      },
    },
    400: errorResponse('Invalid filter/pagination value, or startDate after endDate.'),
    ...commonErrorResponses,
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/incidents/{id}',
  summary: 'Get a single incident',
  description:
    "Authenticated ADMIN, ANALYST, or VIEWER. Includes every associated alert (with each alert's " +
    'own triggering SecurityEvents) and every investigation note, oldest first.',
  tags: [incidentsTag],
  security: [{ bearerAuth: [] }],
  request: { params: incidentIdParamSchema.shape.params },
  responses: {
    200: {
      description: 'The incident.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: z.object({ incident: incidentDetailSchema }),
          }),
        },
      },
    },
    400: errorResponse('id is not a valid UUID.'),
    404: errorResponse('No incident exists with that id.'),
    ...commonErrorResponses,
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/incidents',
  summary: 'Create an incident directly',
  description:
    'ADMIN or ANALYST only. For opening an investigation not tied to a specific detection alert ' +
    '— to link an alert, use POST /api/alerts/{id}/promote-to-incident instead. Does not accept ' +
    'an assignee at creation; use PATCH /:id/assign afterward.',
  tags: [incidentsTag],
  security: [{ bearerAuth: [] }],
  request: { body: { content: { 'application/json': { schema: createIncidentBodySchema } } } },
  responses: {
    201: {
      description: 'Incident created.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: z.object({ incident: incidentSchema }),
          }),
        },
      },
    },
    400: errorResponse(
      'Missing/oversized title or description, invalid severity, or an unknown field.',
    ),
    ...commonErrorResponses,
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/incidents/{id}/status',
  summary: "Change an incident's status",
  description:
    'ADMIN or ANALYST, except CLOSED -> INVESTIGATING (reopening a closed incident), which is ' +
    'ADMIN only. Non-linear transition graph — see docs/architecture.md\'s "Alert Management & ' +
    'Incident Response" for the full table and rationale. Concurrency-safe: a conditional update ' +
    'rejects with 409 if another request changed the status first.',
  tags: [incidentsTag],
  security: [{ bearerAuth: [] }],
  request: {
    params: incidentIdParamSchema.shape.params,
    body: { content: { 'application/json': { schema: changeIncidentStatusBodySchema } } },
  },
  responses: {
    200: {
      description: 'Updated incident.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: z.object({ incident: incidentSchema }),
          }),
        },
      },
    },
    400: errorResponse('Invalid status value or unknown field.'),
    404: errorResponse('No incident exists with that id.'),
    409: transitionErrorResponse,
    ...commonErrorResponses,
    403: errorResponse(
      'Insufficient role, or CLOSED -> INVESTIGATING was attempted by a non-ADMIN specifically.',
    ),
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/incidents/{id}/assign',
  summary: 'Assign or unassign an incident',
  description:
    'ADMIN or ANALYST only. Same policy as alert assignment: `userId: null` unassigns; a non-null ' +
    'target must reference an existing, active, non-VIEWER user.',
  tags: [incidentsTag],
  security: [{ bearerAuth: [] }],
  request: {
    params: incidentIdParamSchema.shape.params,
    body: { content: { 'application/json': { schema: assignIncidentBodySchema } } },
  },
  responses: {
    200: {
      description: 'Updated incident.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: z.object({ incident: incidentSchema }),
          }),
        },
      },
    },
    400: errorResponse('userId does not reference an existing, active, non-VIEWER user.'),
    404: errorResponse('No incident exists with that id.'),
    ...commonErrorResponses,
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/incidents/{id}/notes',
  summary: 'Add an investigation note',
  description:
    'ADMIN or ANALYST only. `content` only — the authenticated caller is always the author; ' +
    'authorId/createdAt/id are never accepted from the client. Notes are append-only: there is no ' +
    'edit or delete endpoint. Whitespace-only content is rejected.',
  tags: [incidentsTag],
  security: [{ bearerAuth: [] }],
  request: {
    params: incidentIdParamSchema.shape.params,
    body: { content: { 'application/json': { schema: createIncidentNoteBodySchema } } },
  },
  responses: {
    201: {
      description: 'Note created.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: z.object({ note: incidentNoteSchema }),
          }),
        },
      },
    },
    400: errorResponse('Empty/whitespace-only or oversized content, or an unknown field.'),
    404: errorResponse('No incident exists with that id.'),
    ...commonErrorResponses,
  },
});

// ---------------------------------------------------------------------------
// Audit logs (Phase 6 audit-log-query remediation)
// ---------------------------------------------------------------------------

const auditActorSummarySchema = registry.register(
  'AuditActorSummary',
  z.object({ id: z.uuid(), email: z.string(), name: z.string(), role: z.string() }).openapi({
    description:
      'A minimal, safe reference to the acting User — includes role (unlike PersonSummary ' +
      'elsewhere) because this endpoint is itself ADMIN-only, so it is not an extra disclosure.',
  }),
);

const auditLogSchema = registry.register(
  'AuditLog',
  z.object({
    id: z.uuid(),
    actor: auditActorSummarySchema.nullable().openapi({
      description:
        'Null when the acting user has since been deleted (onDelete: SetNull) — the log row survives.',
    }),
    action: z.string().openapi({ example: 'alert.status.changed' }),
    resourceType: z.string(),
    resourceId: z.uuid().nullable(),
    metadata: z.record(z.string(), z.unknown()).openapi({
      description:
        'Structured context for this action — reviewed to confirm no writer ever includes a password, token, cookie, Authorization header, or other secret.',
    }),
    createdAt: z.iso.datetime(),
  }),
);

registry.registerPath({
  method: 'get',
  path: '/api/audit-logs',
  summary: 'Search audit logs',
  description:
    'ADMIN only — ANALYST and VIEWER both receive 403. Bounded offset pagination (default limit ' +
    '50, max 100); results are always ordered createdAt DESC. `action` is restricted to the ' +
    'known set of AuditAction values; no arbitrary metadata filtering, no client-controlled sort.',
  tags: ['Audit Logs'],
  security: [{ bearerAuth: [] }],
  request: { query: listAuditLogsQuerySchema },
  responses: {
    200: {
      description: 'Matching audit log entries, newest first.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: z.array(auditLogSchema),
            pagination: z.object({
              page: z.number().int(),
              limit: z.number().int(),
              total: z.number().int(),
              totalPages: z.number().int(),
            }),
          }),
        },
      },
    },
    400: errorResponse(
      'Invalid filter/pagination value, an unrecognized action, or startDate after endDate.',
    ),
    ...commonErrorResponses,
    403: errorResponse('Authenticated as ANALYST or VIEWER — audit logs are ADMIN-only.'),
  },
});

// ---------------------------------------------------------------------------
// Dashboard (Phase 7 — SOC Dashboard Aggregation APIs)
// ---------------------------------------------------------------------------

const dashboardTag = 'Dashboard';

const dashboardRangeResponseSchema = z.object({
  startDate: z.iso.datetime(),
  endDate: z.iso.datetime(),
});

const DASHBOARD_RANGE_DESCRIPTION =
  'Available to ADMIN, ANALYST, and VIEWER alike — this is a read-only SOC surface, not an ' +
  'administrative one. Defaults to the last 24 hours when both startDate and endDate are ' +
  'omitted (a single bound defaults the other side the same way); rejects a resolved range ' +
  "wider than the server's configured maximum. All timestamps are UTC. See " +
  'docs/architecture.md\'s "Dashboard Aggregation & Metric Definitions".';

registry.registerPath({
  method: 'get',
  path: '/api/dashboard/summary',
  summary: 'Aggregate SOC metrics for a time range',
  description:
    `${DASHBOARD_RANGE_DESCRIPTION} totalEvents/failedLogins/criticalAlerts/resolvedAlerts are ` +
    'counted within the range; openAlerts/activeIncidents are current-state snapshots, ' +
    'deliberately not range-bound. suspiciousIps counts distinct sourceIp values behind a fixed ' +
    'set of suspicious SecurityEvent types (not every event).',
  tags: [dashboardTag],
  security: [{ bearerAuth: [] }],
  request: { query: dashboardRangeQuerySchema },
  responses: {
    200: {
      description: 'Aggregated summary metrics.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: dashboardRangeResponseSchema.extend({
              totalEvents: z.number().int(),
              criticalAlerts: z.number().int(),
              activeIncidents: z.number().int(),
              failedLogins: z.number().int(),
              suspiciousIps: z.number().int(),
              openAlerts: z.number().int(),
              resolvedAlerts: z.number().int(),
            }),
          }),
        },
      },
    },
    400: errorResponse(
      'Invalid date, startDate after endDate, an unknown field, or a range exceeding the maximum.',
    ),
    ...commonErrorResponses,
  },
});

const trendPointSchema = z.object({
  bucket: z.iso.datetime().openapi({ description: 'UTC bucket start (date_trunc semantics).' }),
  eventCount: z.number().int(),
  alertCount: z.number().int(),
  incidentCount: z.number().int(),
  failedLoginCount: z.number().int(),
});

registry.registerPath({
  method: 'get',
  path: '/api/dashboard/trends',
  summary: 'Time-bucketed SOC activity for a time range',
  description:
    `${DASHBOARD_RANGE_DESCRIPTION} \`interval\` is \`hour\` or \`day\`; when omitted it is ` +
    'chosen automatically from the resolved range (<=48h -> hourly, otherwise daily). Every ' +
    'bucket in the range is present in the response even if empty (zero-filled) — a quiet ' +
    'period is a real zero, not a gap. The combination of range and interval is rejected with ' +
    "400 if it would generate more points than the server's configured maximum.",
  tags: [dashboardTag],
  security: [{ bearerAuth: [] }],
  request: { query: trendsQuerySchema },
  responses: {
    200: {
      description: 'Zero-filled time-series points, oldest first.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: dashboardRangeResponseSchema.extend({
              interval: z.enum(['hour', 'day']),
              points: z.array(trendPointSchema),
            }),
          }),
        },
      },
    },
    400: errorResponse(
      'Invalid date/interval, startDate after endDate, an unknown field, an excessive range, or too many resulting buckets.',
    ),
    ...commonErrorResponses,
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/dashboard/severity-distribution',
  summary: 'Alert counts by severity for a time range',
  description:
    `${DASHBOARD_RANGE_DESCRIPTION} Uses Alert.severity (detected security conditions), never ` +
    'SecurityEvent.severity. Always all four severities in fixed LOW, MEDIUM, HIGH, CRITICAL ' +
    'order — never alphabetical — with 0 for any severity with no matching alerts.',
  tags: [dashboardTag],
  security: [{ bearerAuth: [] }],
  request: { query: dashboardRangeQuerySchema },
  responses: {
    200: {
      description: 'Alert severity counts, LOW to CRITICAL.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: dashboardRangeResponseSchema.extend({
              distribution: z.array(
                z.object({ severity: z.enum(AlertSeverity), count: z.number().int() }),
              ),
            }),
          }),
        },
      },
    },
    400: errorResponse(
      'Invalid date, startDate after endDate, an unknown field, or a range exceeding the maximum.',
    ),
    ...commonErrorResponses,
  },
});

const timelineEntrySchema = z.object({
  timestamp: z.iso.datetime(),
  type: z.string().openapi({
    description:
      'EventType for a SecurityEvent, ruleId for an Alert, or a fixed label for an Incident.',
  }),
  severity: z.enum(AlertSeverity),
  source: z.enum(['SecurityEvent', 'Alert', 'Incident']),
  summary: z.string(),
  referenceId: z.uuid(),
});

registry.registerPath({
  method: 'get',
  path: '/api/dashboard/timeline',
  summary: 'Recent SOC activity feed for a time range',
  description:
    `${DASHBOARD_RANGE_DESCRIPTION} Merges recent SecurityEvent/Alert/Incident rows into one ` +
    'normalized, newest-first feed (createdAt DESC, referenceId DESC as a deterministic ' +
    'tiebreak) — never a raw database row. Bounded (default limit 50, max 100).',
  tags: [dashboardTag],
  security: [{ bearerAuth: [] }],
  request: { query: timelineQuerySchema },
  responses: {
    200: {
      description: 'Normalized timeline entries, newest first.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: dashboardRangeResponseSchema.extend({ entries: z.array(timelineEntrySchema) }),
          }),
        },
      },
    },
    400: errorResponse(
      'Invalid date/limit, startDate after endDate, an unknown field, or a range exceeding the maximum.',
    ),
    ...commonErrorResponses,
  },
});

const topSourceEntrySchema = z.object({
  sourceIp: z.string(),
  eventCount: z.number().int(),
  failedLoginCount: z.number().int(),
  alertCount: z.number().int(),
});

registry.registerPath({
  method: 'get',
  path: '/api/dashboard/top-sources',
  summary: 'Most active source IPs for a time range',
  description:
    `${DASHBOARD_RANGE_DESCRIPTION} Ranked by total SecurityEvent count within the range, ` +
    "descending (sourceIp ascending as a deterministic tiebreak); empty/'unknown' source IPs " +
    'are never included. Bounded (default limit 10, max 50).',
  tags: [dashboardTag],
  security: [{ bearerAuth: [] }],
  request: { query: topSourcesQuerySchema },
  responses: {
    200: {
      description: 'Top source IPs, highest event count first.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: dashboardRangeResponseSchema.extend({ sources: z.array(topSourceEntrySchema) }),
          }),
        },
      },
    },
    400: errorResponse(
      'Invalid date/limit, startDate after endDate, an unknown field, or a range exceeding the maximum.',
    ),
    ...commonErrorResponses,
  },
});

export function generateOpenApiDocument() {
  const generator = new OpenApiGeneratorV3(registry.definitions);
  return generator.generateDocument({
    openapi: '3.0.0',
    info: {
      title: 'SentinelX API',
      version: '0.8.0',
      description:
        'Authentication & user management (Phase 3), Security Event ingestion/search (Phase 4), ' +
        'Alert Management & Incident Response (Phase 6), the admin-only Audit Log query API ' +
        '(Phase 6 remediation), and the SOC Dashboard Aggregation APIs (Phase 7) — full contract ' +
        'coverage completed and frozen in Phase 8. Health endpoints (`/health*`) are ' +
        'intentionally excluded: infrastructure/liveness probes, not versioned API resources. ' +
        'See docs/api.md for a human-readable summary and docs/architecture.md for the full ' +
        'system design.',
    },
  });
}
