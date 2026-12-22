# SentinelX API — Summary

A human-readable overview of the backend API contract, frozen in Phase 8.
For the exact, generated-from-source contract (every field, every
status code, every schema), use the OpenAPI document itself — this file
deliberately does not duplicate it. See
[docs/architecture.md](architecture.md) for the full system design and the
"Phase 8 — API Contract Hardening" section for how this contract was
verified.

## API documentation

- Interactive Swagger UI: `GET /api/docs`
- Raw OpenAPI 3.0 JSON: `GET /api/docs/openapi.json`

Both are generated at request time from the same Zod schemas that
actually validate every request (`server/src/openapi/registry.ts`,
`server/src/validators/*.ts`) — the document cannot silently drift from
the real implementation the way a hand-written spec could. `/health*` and
`/api/docs*` themselves are intentionally excluded from the document:
infrastructure/liveness probes and a self-referential endpoint, not
versioned API resources (see `tests/integration/apiContract.test.ts`,
which fails the build if any *other* route falls out of sync with the
document in either direction).

## Base URL

`http://localhost:4000` in local development (`API_PORT`, default 4000).
Every endpoint below is prefixed with this origin. There is no separate
API version segment in the path yet (e.g. no `/v1/`) — the whole surface
is implicitly v1.

## Authentication

Two credential types, never interchangeable:

- **Access token** — a short-lived (15 min default, `ACCESS_TOKEN_TTL_SECONDS`)
  JWT (HS256, algorithm pinned on both sign and verify). Returned in the
  JSON body of `login`/`refresh`, sent back as `Authorization: Bearer <token>`.
  Hold it in memory on the client, never `localStorage` (reduces the
  blast radius of an XSS bug — a stolen token expires quickly and isn't
  sitting in storage an injected script can read at leisure).
- **Refresh token** — a longer-lived (7 days default, `REFRESH_TOKEN_TTL_SECONDS`)
  JWT, set as an `httpOnly`, `sameSite=strict`, `secure`-in-production
  cookie scoped to the `/api/auth` path (covers `refresh`, `logout`, and
  any future auth endpoint — not the rest of the API). Never appears in
  any JSON response body. The server stores only a SHA-256 hash of it —
  never the raw token.

Every protected endpoint requires `Authorization: Bearer <accessToken>`
except the four public auth endpoints and `refresh`/`logout`, which
authenticate via the refresh cookie instead (see below).

### Refresh behavior

`POST /api/auth/refresh` rotates the pair: the presented refresh token is
revoked and a new access+refresh pair is issued (same response shape as
`login`). A refresh token is **single-use** — presenting one that was
already rotated away is treated as reuse/compromise of that session
chain: the *entire* chain is revoked (not just the one token) and a
security event is raised, not merely rejected. `POST /api/auth/logout` is
idempotent and safe to call with no cookie at all (a no-op, not an
error) — it always returns 200.

## Roles

Three fixed roles, `ADMIN` / `ANALYST` / `VIEWER`, assigned server-side
only — there is no client-controlled role anywhere, including at
registration (public registration always creates a `VIEWER`; `ADMIN`/
`ANALYST` accounts are provisioned out-of-band — for local/demo use,
`npm run db:seed` (`server/prisma/seed.ts`) idempotently creates
`admin@`/`analyst@`/`viewer@sentinelx.local` demo users plus 12 sample
`LOGIN_FAILURE` events; passwords are overridable via `SEED_*_PASSWORD`
env vars, the seed refuses `NODE_ENV=production` unless
`SEED_ALLOW_PRODUCTION=true`, and demo credentials must be changed or
removed before any real deployment). Authorization is
enforced at the route layer (`requireRole`) and, for the few transitions
that need finer-grained logic than a static role list (e.g. reopening a
closed incident), in the service layer — never assumed from a frontend
restriction. See docs/architecture.md's "Phase 8 — API Contract
Hardening" for the complete endpoint × role matrix.

## Major endpoint groups

| Group | Base path | Summary |
|---|---|---|
| Auth | `/api/auth` | register, login, refresh, logout, current-user lookup — public except `/me` |
| Users | `/api/users` | ADMIN-only directory of accounts |
| Security Events | `/api/events` | ingest + search the raw event stream that feeds detection |
| Alerts | `/api/alerts` | search/detail/status/assignment/promotion-to-incident |
| Incidents | `/api/incidents` | search/detail/create/status/assignment/investigation notes |
| Audit Logs | `/api/audit-logs` | ADMIN-only, read-only query over every audited action since Phase 3 |
| Dashboard | `/api/dashboard` | five read-only SOC aggregation endpoints — summary, trends, severity distribution, activity timeline, top sources |

Full per-endpoint detail (request/response shape, every filter, every
status code) is in the OpenAPI document, not repeated here.

## Pagination

Every list endpoint (`events`, `alerts`, `incidents`, `audit-logs`,
`users`) uses the same convention:

- Request: `page` (default 1) and `limit` (default varies by endpoint,
  50 for most, 20 for users; max 100 everywhere), both bounded, positive
  integers.
- Response: `{ "success": true, "data": [...], "pagination": { "page", "limit", "total", "totalPages" } }`
  — `data` is always the bare array; pagination metadata is always a
  sibling key, never nested inside `data`.

There is no client-controlled sort parameter on any endpoint — every list
is a fixed, documented order (almost always `createdAt` descending,
newest first).

## Error format

Every error response, from every layer (Zod validation, domain errors,
Prisma errors, rate limiting, unexpected failures), uses the same
envelope:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid request",
    "requestId": "c2a6fe43-fc30-4f76-9088-d7dee67e503f"
  }
}
```

`requestId` echoes the `X-Request-Id` response header (generated per
request, or echoed back if the caller supplied one) — the join key
between a client-visible error and the corresponding structured server
log line, which carries the full detail (stack trace, Prisma error code,
etc.) that never reaches the response body. Standard codes:

| HTTP status | `code` | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR` | malformed body/query/params (Zod) |
| 401 | `AUTHENTICATION_ERROR` | missing/invalid/expired token, or bad credentials |
| 403 | `AUTHORIZATION_ERROR` | authenticated, but the role can't do this |
| 404 | `NOT_FOUND` | no such resource |
| 409 | `CONFLICT` / `INVALID_STATE_TRANSITION` | duplicate/unique-constraint clash, or an illegal state transition |
| 429 | `RATE_LIMIT_EXCEEDED` | too many requests (see below); response includes a `Retry-After` header |
| 500 | `INTERNAL_SERVER_ERROR` / `DATABASE_ERROR` | unexpected failure — never a stack trace, SQL, or connection string |

## Rate limiting

Redis-backed (`express-rate-limit` + `rate-limit-redis`), enforced across
all server instances, not per-process. Four independent, non-overlapping
budgets:

- **Registration** — per source IP.
- **Login** — per source IP *and* per submitted email *independently*
  (stacked, so varying only one doesn't bypass the limit).
- **Refresh** — per source IP.
- **Event ingestion** (`POST /api/events`) — per source IP, its own
  separate budget from the auth limiters above (different abuse surface:
  authenticated ADMIN/ANALYST traffic, not anonymous credential-guessing).

Distinct from all of the above: failed-login **account lockout**
(`AUTH_LOCKOUT_*`) is not an HTTP rate limiter at all — it's an
application-level Redis sliding-window counter that locks the *account*
(`User.lockedUntil`) after repeated failures, independent of and
layered under the IP/email HTTP limiters. No other endpoint group
(alerts, incidents, audit-logs, dashboard) has a dedicated rate limiter
today — they rely on authentication and RBAC, not throttling.

## Known contract notes

- No API version segment in the URL yet (see "Base URL" above).
- `/health`, `/health/live`, `/health/ready` are unauthenticated and
  outside the OpenAPI document by design — see docs/architecture.md.
- Docker/a live PostgreSQL+Redis instance is unavailable in this
  development environment; every claim in this document and the OpenAPI
  spec is verified by unit/integration tests against mocked
  repositories/HTTP, static analysis (`tsc`, `eslint`, `prisma validate`),
  and a startup smoke test against unreachable infrastructure — not by a
  live database. See docs/architecture.md's Docker/infrastructure notes.
