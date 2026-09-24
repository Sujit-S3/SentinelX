# SentinelX Architecture

Status: Phase 12 (Production Documentation & Deployment Readiness)
complete. The system is feature-complete end to end — backend (Phases
1–8), frontend (Phases 9–10), and live-infrastructure-verified (Phase
11, against a real Docker Postgres/Redis/BullMQ stack, which found and
fixed the four defects documented in "Phase 11 — Live Infrastructure
Verification" below). This document describes the actual, current
implementation, not an aspirational target — sections are updated in
place as the system changes rather than left to describe a superseded
design. For the frontend specifically, see
[frontend-architecture.md](frontend-architecture.md); for deployment, see
[deployment.md](deployment.md); for the threat model, see
[threat-model.md](threat-model.md).

## System overview

```
┌─────────────┐      HTTPS/JSON       ┌──────────────────────────┐
│  React SPA  │ ───────────────────▶  │   Express API (server)   │
│ (Vite+TS+   │ ◀───────────────────  │  controllers/services/    │
│  Tailwind)  │                       │  repositories/middleware  │
└─────────────┘                       └───────────┬───────────────┘
                                                    │
                        ┌───────────────────────────┼───────────────────────────┐
                        ▼                           ▼                           ▼
                ┌───────────────┐          ┌────────────────┐          ┌────────────────┐
                │  PostgreSQL    │          │     Redis       │          │  Integrations   │
                │ (Prisma ORM)   │          │ rate-limit,     │          │  adapters:      │
                │ users, events, │          │ sliding-window  │          │  IP reputation, │
                │ alerts,        │          │ counters,       │          │  domain rep,    │
                │ incidents,     │          │ refresh-token   │          │  geolocation    │
                │ audit_logs     │          │ denylist,       │          │  (mock now,     │
                └───────────────┘          │ BullMQ queue    │          │  pluggable)     │
                                            └────────┬────────┘          └────────────────┘
                                                     ▼
                                          ┌────────────────────┐
                                          │  Background jobs    │
                                          │  (BullMQ workers):   │
                                          │  brute-force scan,   │
                                          │  anomaly scan,       │
                                          │  reputation refresh  │
                                          └────────────────────┘
```

## Detection data flow

Client action or ingested event → `POST /api/events` (or an internal
service call, e.g. from the login controller) → `SecurityEventService`
persists the event **and a durable detection-dispatch record, atomically**
→ fast synchronous checks (rate limits, account lockout) run inline → the
dispatch record is enqueued for async detection jobs (brute-force window
scan, anomaly scan, reputation lookup), reliably — Redis/BullMQ being
unavailable at enqueue time delays this, but never loses it (see
"Detection Reliability & Dispatch") → a job finds a rule match →
`AlertService` creates an `Alert` with a computed severity, or attaches
the triggering event to an already-existing one if this is a duplicate
finding (see "Alert Deduplication & Evidence Association") → an analyst
reviews it on the dashboard, can promote one or more alerts into an
`Incident`, investigate, add notes, and resolve it. Every state-changing
step writes an `AuditLog` row.

## Technology choices

| Concern | Choice | Why |
|---|---|---|
| Language | TypeScript everywhere | Type safety matters most in security-critical code (auth, RBAC, validation) |
| Backend | Express + TS | Mature middleware ecosystem for security (helmet, rate-limit) |
| ORM | Prisma | Type-safe, parameterized queries; first-class migrations |
| Validation | Zod | Single schema source of truth for input validation + inferred types |
| Database | PostgreSQL | Relational integrity across users/events/alerts/incidents |
| Cache/queues | Redis + BullMQ | Sliding-window counters, rate-limit store, refresh-token revocation, background jobs |
| Auth | Argon2id + JWT access/refresh | OWASP-recommended password KDF; short-lived access token, rotated refresh token |
| Logging | pino + pino-http | Structured JSON logs, suitable for a security product |
| Testing | Vitest + Supertest | Fast, native TS/ESM, one runner for unit + integration |
| Frontend | React + TS + Vite + Tailwind | Dark, data-dense SOC-style UI rather than a generic admin template |
| API docs | OpenAPI via Zod schemas + Swagger UI | Docs generated from the same schemas used for validation, can't drift |
| Containers | Docker + docker-compose | Local dev matches deployment |
| CI | GitHub Actions | Lint + typecheck + test + build on every push |

## Database schema

Implemented in `server/prisma/schema.prisma` (migrations:
`20260921000000_init_foundation_schema`,
`20260921100000_add_security_event_severity_and_indexes`,
`20260922000000_add_source_reported_severity`,
`20260922120000_add_alert_detection_fields`,
`20260922180000_add_detection_dispatch`). Full
field-by-field definitions, every relation's `onDelete` behavior and why,
and every index's query justification live in
[docs/database-schema.md](database-schema.md) — this section is just the
shape:

- **User** — id, email, passwordHash, role (`ADMIN|ANALYST|VIEWER`), isActive, failedLoginCount, lockedUntil, lastLoginAt/Ip
- **RefreshToken** — rotated per use, hashed at rest, revocation chain for theft detection
- **SecurityEvent** — id, type, severity (authoritative), sourceReportedSeverity? (provisional/client-claimed), sourceIp, userId?, metadata, geo, createdAt (indexed for scan/search queries — see "Security Event Ingestion & Search" below). `severity` was added in Phase 4 (reusing `AlertSeverity`, not on this model in the original Phase 2 schema); `sourceReportedSeverity` was added in a Phase 4 remediation once ingestion needed a non-authoritative counterpart — see "Security Event Severity Trust Model."
- **DetectionDispatch** — the durable outbox record tracking whether detection has run for a `SecurityEvent`: `status` (`PENDING|PROCESSING|COMPLETED|FAILED`), `attempts`, `availableAt`, `processedAt`, `lastError`. One per event (`eventId` unique), created atomically with it. Added in the Phase 5 reliability remediation — see "Detection Reliability & Dispatch."
- **Alert** / **AlertEvent** — severity, status, sourceIp, `ruleId` (which detector fired), `dedupeKey` (unique, the idempotency mechanism — see "Detection Engine Architecture" below), `metadata` (structured detector evidence), the events that triggered it. `ruleId`/`dedupeKey`/`metadata` were added in Phase 5 — see "Detection Engine Architecture."
- **Incident** / **IncidentAlert** / **IncidentNote** — analyst investigation workflow
- **AuditLog** — every state-changing action, who/what/when
- **ReputationCache** — caches external IP/domain reputation lookups (consumed by Phase 5's reputation detectors)

Enums: `Role`, `EventType` (LOGIN_SUCCESS, LOGIN_FAILURE,
MULTIPLE_FAILED_LOGINS, SUSPICIOUS_IP, SUSPICIOUS_DOMAIN,
PRIVILEGE_CHANGE, UNUSUAL_ACCESS, API_ABUSE, RATE_LIMIT_TRIGGERED),
`AlertSeverity` (LOW, MEDIUM, HIGH, CRITICAL), `AlertStatus`,
`IncidentStatus`, `ReputationSubjectType` (IP, DOMAIN — added during
Phase 2, not in the original enum list; see database-schema.md),
`DetectionDispatchStatus` (PENDING, PROCESSING, COMPLETED, FAILED — added
in the Phase 5 reliability remediation).

## Configuration architecture

`config/env.ts` defines one Zod schema for every environment variable the
server accepts and fails fast (throws before anything else runs) if a
required value — including either JWT secret being under 32 characters —
is missing or malformed. `config/index.ts` reshapes the validated, flat
`env` object into a namespaced `config` object (`config.database.url`,
`config.jwt.accessSecret`, `config.logging.level`, …) that the rest of the
server imports. Business code never reads `process.env` or `config/env.ts`
directly — only `config/index.ts` does.

## Logging architecture

`utils/logger.ts` is the single pino instance, with a `redact` list as
defense-in-depth against ever logging a password/token/secret field.
`middleware/requestLogger.ts` wraps `pino-http` with a **minimal explicit
serializer** — only `{id, method, url}` for the request and `{statusCode}`
for the response — so headers (Authorization, Cookie, etc.) are never
serialized into a log line in the first place, rather than relying solely
on redaction to catch them after the fact. Every request gets a UUID
correlation id (reusing an inbound `X-Request-Id` header if the caller
supplied one), echoed back as a response header and included in every
error response body. Prisma's own internal warn/error diagnostics are
routed through the same pino instance (event-based logging) instead of
Prisma's default plain-text console output, so all server logs are
structured JSON consistently. `pino-pretty` is used only when
`NODE_ENV=development`.

## Error architecture

`utils/errors.ts` defines an `AppError` base class and typed subclasses
(`ValidationError`, `AuthenticationError`, `AuthorizationError`,
`NotFoundError`, `ConflictError`, `RateLimitError`, `DatabaseError`,
`ExternalServiceError`, `ConfigurationError`), each with a stable `code`
and HTTP `statusCode`. `middleware/errorHandler.ts` is the single place
that turns any thrown error into a response, always shaped as
`{ success: false, error: { code, message, requestId } }`:

- `ZodError` → 400 `VALIDATION_ERROR` (includes field-level `details` —
  safe to expose, that's the point of a validation error)
- Any `AppError` → its own `code`/`statusCode`
- `Prisma.PrismaClientKnownRequestError` → `P2002` (unique constraint) maps
  to 409 `CONFLICT`, `P2025` (not found) maps to 404 `NOT_FOUND`, anything
  else maps to 500 `DATABASE_ERROR`
- Anything else → 500 `INTERNAL_SERVER_ERROR` with a fixed, generic message

The response body **never** varies by environment — no stack traces, raw
driver messages, connection strings, or file paths reach the client in
development or production. Full detail (stack, cause, context) goes only
to the server-side log line, joined to the response via `requestId`.

## Health & readiness architecture

Three endpoints, deliberately different semantics (the standard
liveness/readiness split, plus a general summary):

- `GET /health/live` — process-alive only, never touches Postgres/Redis;
  what an orchestrator should use to decide whether to kill/restart a
  container.
- `GET /health/ready` — actually calls `SELECT 1` (via Prisma's
  parameterized `$queryRaw`, not string-built SQL) and `redis.ping()`;
  200 only if both succeed, 503 otherwise; what an orchestrator should use
  to decide whether to route traffic to this instance.
- `GET /health` — general-purpose summary for simple uptime monitors:
  always 200 while the process is up, with a best-effort dependency
  snapshot attached rather than gating the status code on it.

None of the three ever include a connection string, hostname, or any other
credential/internal-topology detail — only `'ok' | 'error'` per
dependency.

**Startup robustness**: `server.ts` connects to Postgres and Redis before
importing `app.ts` or calling `app.listen()`, failing fast (`logger.fatal`
+ `process.exit(1)`) if either is unreachable.

An earlier phase's smoke-testing against a down Redis found this crashed
via an *unhandled* rejection instead of that intended fatal-log path, and
misattributed it to ioredis's own `retryStrategy` throwing internally.
Phase 9 traced the actual cause with an instrumented reproduction
(monkey-patching `connect`/`sendCommand` to capture stack traces) and
found two real, distinct bugs, both now fixed:

1. **BullMQ's Redis connections had no `'error'` listener at all**
   (`jobs/connection.ts`'s `createBullMQConnection`). Node's EventEmitter
   contract specifically treats an `'error'` event with zero listeners as
   an uncaught exception, unlike every other event name — any connection
   failure on the Worker/Queue's own Redis connection crashed the process
   outright. Fixed by attaching a logging handler in the factory itself,
   so every caller gets one automatically. This didn't change the
   connections' reconnection policy (still unbounded retries, by design —
   see the factory's own comment for why a background worker should keep
   retrying indefinitely while a foreground request should not).
2. **The real culprit**: `rate-limit-redis`'s `RedisStore` constructor
   (used by `middleware/rateLimiter.ts`) fires two Lua-script-preload
   commands it neither awaits nor attaches a `.catch()` to
   (`this.incrementScriptSha = this.loadIncrementScript()`) — a bug in
   that dependency, not fixable by changing how this codebase calls
   `sendCommand`. Several route files (`auth.routes.ts`,
   `securityEvent.routes.ts`) construct a rate limiter — and therefore a
   `RedisStore` — at module-import time. Since `server.ts` used to
   `import { createApp } from './app'` as a static top-level import, that
   entire chain (and its unawaited script-preload commands) ran
   *before* `connectRedis()` ever had a chance to run, let alone
   succeed — triggering ioredis's implicit auto-connect-on-command, which
   can reject with nothing listening for it. Fixed by making that import
   dynamic (`await import('./app.js')`) and moving it to *after* the
   `connectDatabase()`/`connectRedis()` try/catch: a static import is
   structurally resolved before any of a module's own code runs, so only
   a dynamic import can be deferred until infrastructure is confirmed
   connected (or the process has already exited). Verified empirically:
   before the fix, an unreachable Redis produced repeated `ECONNREFUSED`
   noise and a `FATAL Unhandled promise rejection`; after, a single clean
   `FATAL Failed to connect to required infrastructure during startup`
   with the real Prisma/ioredis error attached, then a normal exit.

`server.ts` still keeps its top-level `uncaughtException`/
`unhandledRejection` handlers as a last-resort safety net for anything
else with the same pattern in the future — but they are no longer what
actually handles the startup-failure case in practice.

## Auth & authorization

**Password hashing** (`services/password.service.ts`): Argon2id, OWASP
baseline params (19 MiB memory, timeCost 2, parallelism 1). `hashPassword`/
`verifyPassword` are the only functions that touch a raw password;
`verifyPassword` never throws (a malformed hash is just a failed
verification), and the argon2 library's compare is constant-time by
design.

**JWTs** (`services/token.service.ts`): HS256, explicitly pinned on both
sign and verify (never derived from the token's own header — this is what
actually prevents `alg:none` and algorithm-confusion attacks, not just a
convention). Access tokens (15 min default) carry `sub`, `role`, `iss`,
`aud`, `iat`, `exp`, `jti`; refresh tokens carry the same minus `role`.
Access and refresh use the *same* issuer but *different* audiences
(`sentinelx-access` vs `sentinelx-refresh`) — belt-and-suspenders on top of
already using different secrets, so a misconfiguration that shared a
secret still couldn't let one token type pass as the other. Every
verification failure (bad signature, expired, wrong issuer/audience,
missing claim, malformed) collapses to the same generic error — callers
never learn which specific check failed.

**Why HS256, not RS256/ES256**: considered and deliberately not changed.
Asymmetric signing earns its complexity (key-pair management/rotation)
when a *separate* service needs to verify tokens without being trusted to
issue them. SentinelX is one monolithic API that both issues and verifies
every token — HS256 is simpler and equally sound for that shape. Revisit
if a separate verifier service is ever introduced.

**Refresh-token rotation** (`services/auth.service.ts`): the DB never
sees a raw refresh token, only `sha256(token)` (a fast hash is
deliberate here — unlike a human password, a signed JWT is already
high-entropy, so Argon2's slowness would add latency for no security
benefit). Each `RefreshToken` row's `id` **is** the JWT's `jti`, so
looking up the presented token is a single indexed read. On every
`/api/auth/refresh` call: verify the JWT → look up the row by `jti` →
confirm its hash matches → reject if revoked or expired → rotate (new
row created, old row's `revokedAt`/`replacedByTokenId` set) → new access
+ refresh pair issued.

**Reuse detection**: presenting a token whose DB row is already
`revokedAt`-set (i.e. it was already rotated away, or logged out) is
treated as "refresh token reuse detected" — deliberately not "confirmed
attacker," since a legitimate cause (e.g. a retried request after a
dropped response) can look identical from the server's side. The response
is still a generic 401. Internally, the *entire forward chain* from the
reused token (following `replacedByTokenId` links, bounded at 1000 hops)
is revoked, so if the token did leak, whatever was issued after it is
also invalidated — the user has to log in again. Only that one session's
chain is affected, not the user's other active sessions on other devices.

**Timing side-channel**: rejecting "unknown email" / "inactive account" /
"locked account" without ever calling `verifyPassword` would make those
responses measurably faster than a wrong-password rejection (Argon2 costs
tens of ms) — an identical JSON body doesn't help if the *response time*
still tells an attacker whether an email is registered. Every early-reject
path in `login()` runs a dummy Argon2 verification against a fixed
placeholder hash before rejecting, to equalize the cost.

**Middleware**: `requireAuth` verifies the access JWT and attaches
`req.user = {id, role}` — stateless, no database lookup on every request
(a documented tradeoff: an `isActive`/lockout change takes up to one
access-token TTL, ≤15 min, to take effect on already-issued access
tokens; `refresh` always re-checks the database, so revocation there is
immediate). `requireRole(...roles)` is an **explicit allowlist**, not an
implicit ADMIN-outranks-ANALYST hierarchy — a route open to both lists
both (`requireRole('ADMIN', 'ANALYST')`) so every route's authorization is
readable directly from its own middleware chain rather than a hierarchy
rule defined elsewhere. Neither middleware ever trusts a role from a
header or body field — only from a verified JWT's `role` claim.

**Account lockout / brute-force protection**
(`services/loginProtection.service.ts`): a true Redis **sliding window**,
independently keyed by normalized email (`sentinelx:auth:failures:email:<email>`)
and by source IP (`sentinelx:auth:failures:ip:<ip>`) — not INCR+EXPIRE,
which resets its whole count to zero the instant a fixed TTL elapses
regardless of how recently the last failure actually happened, letting a
burst that straddles that reset instant look like two separate small
bursts instead of one continuous one.

- **Algorithm**: each key is a Redis sorted set (ZSET). Every failure is
  its own member — `${now}-${randomUUID()}`, unique per event so two
  failures in the same millisecond never collide/overwrite each other —
  scored by its own timestamp in milliseconds. On every failed login:
  `ZREMRANGEBYSCORE` prunes every member older than `now - window`
  (exclusive, so a member exactly at the boundary is kept — the window is
  the closed interval `[now - window, now]`), `ZADD` adds the new
  failure, `PEXPIRE` refreshes the key's TTL to the window duration, and
  `ZCARD` returns the resulting count. A failure's age is therefore
  always measured from *now*, never from a calendar/bucket-aligned reset
  point.
- **Atomicity**: the four commands above run inside one Redis `MULTI`/
  `EXEC` transaction, not a Lua/`EVAL` script. Redis guarantees no other
  client's commands can interleave within a `MULTI`/`EXEC` block — the
  same atomicity guarantee Lua scripting provides — and this sequence has
  no branching that needs server-side conditional logic, so Lua's extra
  capability isn't needed. This is what prevents the classic race
  ("request A reads count, request B reads count, both then write based
  on a now-stale read") between two concurrent failed-login attempts.
- **Key lifecycle**: `PEXPIRE` is refreshed on every write, so a key with
  no further failures disappears on its own once the window elapses —
  never an unbounded/forgotten key. A missing/empty IP (or email) is
  normalized to a single shared `unknown` bucket rather than becoming a
  new degenerate key per malformed attempt.
- **Threshold semantics**: crossing the configurable threshold (default 5
  failures within the configurable window, default 15 min) sets
  `User.lockedUntil` (configurable duration, default 15 min) and emits a
  `MULTIPLE_FAILED_LOGINS` `SecurityEvent` plus an `auth.account.locked`
  audit entry — unchanged from the original design, only the counting
  mechanism underneath changed.

A separate Redis structure (a per-IP `SET` of the distinct emails that
failed from it, refreshed on each add) tracks "one IP targeting many
usernames" as a raw signal — deliberately left as a plain expiring set
rather than folded into the sliding-window remediation above, since it
answers a different question (*which* accounts, not *how many events in
what time span*) and no detection/alerting rule consumes it yet; that's
explicitly Phase 5's job, needing no changes to this ingestion path.

**This is a distinct control from generic HTTP rate limiting** (below):
login-failure tracking counts *failed authentication attempts specifically*
and drives account lockout; HTTP rate limiting counts *all requests to an
endpoint* regardless of outcome and returns 429. A request that fails
login-failure tracking's threshold gets a 401 with `User.lockedUntil` set;
a request that fails rate limiting never reaches the controller at all.
They use separate Redis key namespaces and separate code paths.

**Rate limiting** (`middleware/rateLimiter.ts`): Redis-backed
(`express-rate-limit` + `rate-limit-redis`, shared across all instances,
not per-process) on `/api/auth/register`, `/login`, and `/refresh`.
`/login` stacks *two independent* limiters — one keyed by IP, one by
normalized email — specifically so varying only one identifier (rotating
IPs against one target email, or trying many emails from one IP) still
hits the other. **Scope**: this bounds *this server's* exposure to
brute-forcing; it does not by itself stop a sufficiently distributed
attack spread across enough source IPs and target emails to stay under
both thresholds — that's what the lockout mechanism above and, later,
Phase 5's IP-reputation/anomaly detection are for.

**User API** (`/api/users`): `GET /` and `GET /:id`, admin-only, are the
only endpoints implemented this phase. `PATCH /:id/status` (and the "don't
let an admin lock out the last active admin" safeguard it would need) was
deliberately not built — it isn't required for authentication to work, and
the brief flagged it as conditional/risky scope; better added in a phase
actually about user management.

## CSRF analysis

The refresh token is the only credential carried in a cookie (the access
token lives in the response body, held in memory by the client, never a
cookie) — so CSRF only needs analysis for `/api/auth/refresh`.

- `sameSite=strict` (not `lax` or `none`) means the browser will not
  attach the cookie to **any** cross-site request, including top-level
  navigations from an external link — the strongest available setting.
  A malicious page auto-submitting a request to `/api/auth/refresh`
  simply won't carry the cookie at all, which structurally prevents the
  classic CSRF pattern without needing a CSRF token.
- The cookie's `path=/api/auth` further scopes it away from every other
  endpoint on the same origin — it is only ever sent to the auth
  sub-tree (`/refresh`, `/logout`, etc.), never to `/api/events`,
  `/api/alerts`, and so on. *(Originally scoped to exactly
  `/api/auth/refresh`; widened in Phase 11 after live browser testing
  found that a real, path-aware cookie jar — unlike the mocked tests
  that previously covered this — never attaches a cookie to a request
  outside its own path, so `/api/auth/logout` never actually received
  it and could not revoke the session. See "Phase 11 — Live
  Infrastructure Verification" below.)*
- CORS (`config.cors.origin`) is a single explicit origin from env, never
  a wildcard, with `credentials: true` — so only the configured client
  origin's JS can make credentialed cross-origin calls at all, and
  `sameSite=strict` restricts *that* to genuinely same-site requests.
- No CSRF token/library was added — it would be redundant defense given
  the above, and the brief is explicit that one shouldn't be added "just
  for appearance."
- **Deployment constraint this implies**: `sameSite=strict` only sends
  the cookie for requests the browser considers *same-site* (same
  registrable domain — `localhost:5173` and `localhost:4000` both count,
  regardless of port, which is why local dev works). If a future
  deployment puts the frontend and backend on genuinely different
  registrable domains (e.g. `app.example.com` calling
  `api.other-domain.com`), refresh would silently stop working for
  legitimate traffic too, not just attackers — that would need revisiting
  (most likely `sameSite=none` + `secure` + a real double-submit CSRF
  token) rather than assuming today's design travels unchanged to every
  future deployment topology.

## Security Event Ingestion & Search

Phase 4 turns `SecurityEvent` from an internal-only side effect of
authentication into a general, reusable event layer: `POST /api/events`
lets authorized clients ingest events directly, `GET /api/events` and
`GET /api/events/:id` are the primary analyst investigation surface. This
is deliberately just the event layer — no detection rules, alerts,
incidents, or dashboard aggregation live here; those are Phase 5+.

**Event lifecycle**: created either as a side effect (auth flows, via the
existing best-effort `recordSecurityEvent`, unchanged) or directly via the
API (`createEvent`, which throws on failure since for that caller the
create *is* the request) — read via `listEvents`/`getEventById`. All three
read/write operations, plus the DTO/serializer, live in
`services/securityEvent.service.ts`, reusable by "authentication, future
detection engine, future alert engine, other security workflows" without
any of them coupling to Phase 5 logic. `repositories/securityEvent
.repository.ts` is the only place that touches Prisma for this model.

**Ingestion authorization**: `ADMIN` and `ANALYST` only — `VIEWER` is
read-only (search + single event, not create). Enforced with the existing
`requireAuth`/`requireRole('ADMIN', 'ANALYST')` middleware; no new
authentication mechanism was introduced. A future machine-to-machine
ingestion path (e.g. a log shipper with its own credential) is an
extension point on the *same* JWT-based `requireAuth`, not a second auth
system — out of scope for this phase.

**Field trust policy** (`POST /api/events`):

| Field | Who controls it | Why |
|---|---|---|
| `type` | Client (validated enum) | Describes what happened; not a trust-sensitive classification. |
| `sourceReportedSeverity` | Client (optional, validated enum) | **Not authoritative** — see "Security Event Severity Trust Model" below. `severity` itself is not accepted from the client at all. |
| `userId` | Client (optional, validated) | Names *who the event is about*, not the caller — an analyst reporting on a different user's activity is the normal case, not an edge case. Verified against a real user first (`ValidationError` on a dangling id) rather than trusting an arbitrary string through to a raw FK-constraint failure. |
| `sourceIp` | Client (optional, validated) or server fallback | See Source IP policy below. |
| `metadata` | Client (validated, bounded) | See Metadata restrictions below. |
| `severity`, `role`, `id`, `createdAt`, any other field | Never — rejected outright | `.strict()` Zod schemas reject unknown keys; there is no code path that reads a role/identity from the request body anywhere in the app. `severity` specifically is rejected rather than silently accepted-and-ignored (see below) — a client that tries to set it gets a clear 400, not a false impression that it worked. |

### Security Event Severity Trust Model

*(Added in a Phase 4 remediation, after the architecture gate flagged that
`POST /api/events` originally let any ADMIN/ANALYST caller set `severity`
directly, with no distinction from a trusted internal signal.)*

**Facts vs. classification.** A `SecurityEvent` records a fact: a login
failed, from this IP, for this user, at this time. *How severe that fact
is* is a downstream analytical judgment, not a fact itself. The intended
pipeline is:

```
Security Event  →  Detection Engine  →  Evidence / Detection Result  →  Severity Classification  →  Alert
```

`severity` on `SecurityEvent` is the *authoritative* input to that
pipeline. Letting an arbitrary caller set it directly — even an
authenticated, authorized ADMIN — would let a human bypass detection
logic that doesn't even exist yet (Phase 5) and inject a fact that looks
machine-verified but isn't.

**Trust boundary.** Exactly two kinds of caller can influence a
`SecurityEvent` row, and only one of them is trusted with authoritative
severity:

| Caller | Path | Severity |
|---|---|---|
| Internally generated events — auth flows today (`LOGIN_SUCCESS`, `LOGIN_FAILURE`, `MULTIPLE_FAILED_LOGINS`, `UNUSUAL_ACCESS`), the Phase 5 detection engine later | `recordSecurityEvent()`, called only from trusted application code, never from an HTTP handler | **Authoritative** — the caller sets `severity` directly (e.g. lockout and refresh-token-reuse detection both pass `HIGH`, unchanged since Phase 3) |
| Manually/API-ingested events | `POST /api/events` → `createEvent()` | **Not authoritative** — `severity` is always stored as `LOW`; the caller's role (even ADMIN) does not change this |

**Being an ADMIN is not the same as being the detection engine.** An
administrator is an authorized human user of the API — RBAC governs
*whether they may call the endpoint at all*, not *whether their input
becomes a trusted security fact*. Nothing in `createEvent()` branches on
`req.user.role`; the authoritative severity is unconditionally `LOW` for
every request that reaches it, regardless of who's calling.

**Data model.** The smallest additive change that preserves everything
(Phase 3 events, Phase 4 search, Phase 5 detection, and auditability)
without redesigning the schema or adding a trust framework: a second,
always-nullable column.

- `severity: AlertSeverity` (unchanged) — authoritative. Defaults to
  `LOW`. Only ever set by `recordSecurityEvent`.
- `sourceReportedSeverity: AlertSeverity?` (new) — provisional. Null for
  every internally generated event (nothing reported it; the event's own
  trusted creator *is* the source). Optionally set by a manual caller via
  `createEvent`, and preserved as-is — never copied into, or allowed to
  influence, `severity`. This is the auditability requirement: the
  caller's claim isn't discarded, and it isn't quietly relabeled as
  system-derived either.

**Why not just delete `severity` from ingestion silently?** Accepting a
field and ignoring it would be worse than rejecting it — a caller who
sent `severity: "CRITICAL"` and got back `200 OK` would reasonably assume
it took effect. `.strict()` on `createEventBodySchema` rejects `severity`
outright (400) if a client tries to send it at all; `sourceReportedSeverity`
is the field that exists instead, named and documented (both in this file
and in the generated OpenAPI spec) as non-authoritative.

**Search semantics.** `GET /api/events?severity=...` filters the
authoritative `severity` column only. There is no
`sourceReportedSeverity` query filter — adding one wasn't requested, and
doing so would make `severity`'s meaning ambiguous (which severity does
"?severity=CRITICAL" mean?). If provisional-severity filtering is ever
needed, it should be its own explicitly-named parameter, not an implicit
second meaning of `severity`.

**Phase 5's responsibility.** The detection engine is what's actually
authorized to *decide* severity — by calling `recordSecurityEvent`
directly (trusted internal code path) or, more likely, by computing and
writing `Alert.severity` from its own evidence/classification logic
downstream of `SecurityEvent`. Nothing in this remediation builds that
logic; it only makes sure `POST /api/events` can't be used to fake its
output ahead of time.

**Validation**: Zod schemas in `validators/securityEvent.validators.ts`,
using `z.nativeEnum` against Prisma's own generated `EventType`/
`AlertSeverity` enums (not a hand-copied string list, so a future schema
change can't silently drift from validation). `.strict()` on both the
create body and the search query rejects any unrecognized field.

**Source IP policy**: `req.ip` reflects the direct TCP peer address —
`trust proxy` is not enabled anywhere in this app (Express's safe
default), so it is not spoofable via a client-supplied `X-Forwarded-For`
header. That's the address used for every *server-generated* event
(unchanged from Phase 3's auth flows). For *ingested* events, `sourceIp`
is a distinct, explicitly-validated (IPv4/IPv6 format) body field naming
the event's subject — e.g. an address an analyst observed elsewhere, not
necessarily the caller's own — falling back to the request's own address
only when omitted. These are deliberately not conflated: request IP is
about *who is calling the API*; event `sourceIp` is about *what the event
is describing*.

**Metadata restrictions**: validated as a plain object, bounded to 10KB
serialized (generous for real forensic context — a handful of key/value
pairs, maybe a small nested object — while ruling out using it as a blob
store; a structure large/deep enough to matter is also large in bytes, so
this one bound covers size and complexity without a separate depth
walker). A case-insensitive denylist rejects top-level and one-level-nested
keys named `password`, `passwordHash`, `token`, `accessToken`,
`refreshToken`, `secret`, `apiKey`, `authorization`, or `cookie` — a real,
cheap, documented backstop against the obvious mistake, not a general JSON
security language; it cannot catch every way a secret could be smuggled in
under an unrelated key name, and doesn't try to.

**Search filters**: `type`, `severity` (authoritative only — see
"Security Event Severity Trust Model" above), `sourceIp`, `userId`,
`startDate`, `endDate`, freely combinable. Dates require an explicit ISO 8601
UTC/offset marker (`z.string().datetime({offset: true})`) — an ambiguous
or bare date is rejected rather than silently interpreted — and
`startDate` after `endDate` is a validation error. There is no
client-controlled sort: results are always `createdAt DESC`, and no
sort/order query parameter is accepted at all (the simplest possible
defense against arbitrary `ORDER BY` injection — there's nothing to
allowlist because nothing is exposed).

**Pagination**: bounded offset pagination — `page` (default 1),
`limit` (default 50, maximum 100; a request above the maximum is rejected
with a validation error, not silently clamped). Response shape:
`{ success: true, data: [...events], pagination: { page, limit, total,
totalPages } }`. This is a small, deliberate divergence from the existing
`GET /api/users` shape (`data: { users, total, page, limit }`, no
`totalPages`) — flagged here as a known, minor inconsistency worth
reconciling later rather than silently left undocumented; not fixed now
since changing an existing endpoint's contract is out of this phase's
scope.

**Rate limiting**: `POST /api/events` has its own Redis-backed limiter
(`config.events.rateLimit`, IP-keyed), entirely separate from login-failure
sliding-window tracking (`config.auth.lockout`) — different config
namespace, different Redis key prefix (`rl:events:ingest:ip` vs.
`sentinelx:auth:failures:*`), different purpose (generic request-volume
abuse vs. authentication-failure-specific brute-force detection). `GET`
search is not rate-limited in this phase — read amplification wasn't
flagged as this phase's abuse target, and the existing `requireAuth`
already bounds who can call it.

**Authorization matrix**:

| Role | Create | Search / Get |
|---|---|---|
| ADMIN | ✅ | ✅ |
| ANALYST | ✅ | ✅ |
| VIEWER | ❌ (403) | ✅ |
| Unauthenticated | ❌ (401) | ❌ (401) |

No tenant isolation was added — the architecture is not multi-tenant, and
inventing one here would be unjustified scope.

**Relationship to Phase 5**: this event layer is the *only* thing Phase 5's
detection engine needs to already exist — `recordSecurityEvent` (writes)
and `listEvents`/`getEventById` (reads) are both already reusable by a
future background job without modification. Nothing here computes an
alert, runs a detection rule, or aggregates anything; Phase 5 adds that on
top, not into, this layer.

## Detection Engine Architecture

Phase 5 turns the event layer from Phase 4 into an actual analysis
pipeline: `SecurityEvent` → **enqueue** → **worker** → **orchestrator** →
**detectors** → **severity classifier** → **AlertService** (dedup-checked
create). Nothing upstream of this (event ingestion, auth flows) changed
its own responsibilities — it gained exactly one new call each
(`enqueueDetectionJob`), described below.

```
POST /api/events  ──┐
                     ├─▶ SecurityEvent persisted ─▶ enqueueDetectionJob(event.id)
auth flow event   ───┘                                        │
                                                                ▼
                                                     BullMQ "sentinelx-detection"
                                                                │
                                                                ▼
                                                      Detection worker (same
                                                      process as the API this
                                                      phase — jobs/detectionWorker.ts)
                                                                │
                                                                ▼
                                          DetectorRegistry.getDetectorsFor(event.type)
                                                                │
                                    ┌────────────┬────────────┬┴───────────┬────────────┬──────────┐
                                    ▼            ▼            ▼            ▼            ▼          ▼
                              BruteForce   Suspicious   Impossible    IP          Domain     Anomaly
                              Login        Login        Travel        Reputation  Reputation Detector
                                    │            │            │            │            │          │
                                    └────────────┴─────┬──────┴────────────┴─────┬──────┴──────────┘
                                                        ▼                        ▼
                                              DetectionOutcome            (each isolated by
                                            (finding / no_finding /        try/catch — one
                                       insufficient_data / not_applicable/  detector's failure
                                            provider_unavailable)           never blocks another)
                                                        │
                                                (status === 'finding')
                                                        ▼
                                              SeverityClassifier.classify(finding)
                                                        ▼
                                          AlertService.createAlertFromFinding
                                        (dedupeKey unique-constraint = idempotent)
                                                        ▼
                                                Alert + AlertEvent rows
```

### Detector contract (`detection/types.ts`)

Every detector implements one interface:

```ts
interface IDetectionRule {
  readonly ruleId: string;
  readonly name: string;
  readonly interestedEventTypes: readonly EventType[]; // registry dispatch
  readonly enabled: boolean;
  evaluate(context: DetectionContext): Promise<DetectionOutcome>;
}
```

`DetectionContext` carries only the triggering `SecurityEvent` — detectors
needing more history query repositories themselves, scoped to bounded time
windows, rather than the orchestrator pre-fetching a large context blob.

`DetectionOutcome` is a discriminated union with **five** explicit states,
never a boolean:

| Status | Meaning | Never treated as |
|---|---|---|
| `finding` | A rule matched; carries a `DetectionFinding` | — |
| `no_finding` | Evaluated, nothing matched | a finding |
| `insufficient_data` | Not enough history to say anything (e.g. no prior login to compare against) | a finding, or "clean" |
| `not_applicable` | This event doesn't carry what the rule needs (e.g. no domain in metadata) | a finding |
| `provider_unavailable` | An external adapter (reputation/geo) threw | **malicious**, and never `CRITICAL` |

This is the direct implementation of the project's detection-engine
requirement that a detector or provider failure must never be silently
reclassified as a real (let alone severe) finding — see "Failure handling"
below.

A `DetectionFinding` carries `ruleId`, a human-readable `reason`,
structured `evidence` (`Prisma.InputJsonObject` — becomes `Alert.metadata`
verbatim), the `triggeringEventIds` (become `AlertEvent` links),
`subject` (`sourceIp`/`userId`/`domain`, used to populate `Alert.sourceIp`),
and `dedupeDimensions` (raw values a detector considers "the same
finding" — e.g. `['ip', '203.0.113.7']` — which `AlertService` turns into
an actual dedupe key; detectors don't know about bucketing mechanics).
**No detector sets `AlertSeverity` itself** — only `SeverityClassifier`
does, reading each rule's evidence (see below).

### Registry & orchestrator (`detection/registry.ts`, `detection/orchestrator.ts`)

`DetectorRegistry.getDetectorsFor(eventType)` filters registered,
`enabled` detectors by `interestedEventTypes` — this is what keeps the
system from running all six detectors on every single event (e.g. the
domain-reputation detector only runs for `SUSPICIOUS_DOMAIN` events).
`detection/defaultRegistry.ts` is the application's populated singleton;
tests construct their own throwaway `DetectorRegistry` instead.

`runDetectionForEvent(eventId, registry?)` loads the event, asks the
registry which detectors apply, and runs each **inside its own
try/catch** — one detector throwing is logged and treated as "no finding
from this detector," never as a reason to skip the remaining detectors or
fail the job. Only a failure to load the event itself (e.g. a transient DB
error) propagates out, which is exactly what should trigger BullMQ's
job-level retry.

### The six detectors (`detection/detectors/`)

| Detector | Triggers on | Signal | Config |
|---|---|---|---|
| **BruteForceLoginDetector** | `LOGIN_FAILURE` | Counts `LOGIN_FAILURE` events in a window, independently by source IP and by account (both dimensions represented explicitly in evidence; whichever crosses its threshold becomes the dedupe dimension, IP taking priority if both cross) | `detection.bruteForce.{ipThreshold, accountThreshold, windowSeconds}` |
| **SuspiciousLoginDetector** | `LOGIN_SUCCESS` | Two independent signals: (a) preceded by a burst of failed attempts for the same account, (b) from a source IP never seen for this user in a bounded lookback window (suppressed on a user's first-ever login, which is trivially "new") | `detection.suspiciousLogin.{priorFailuresThreshold, windowSeconds, ipHistoryDays}` |
| **ImpossibleTravelDetector** | `LOGIN_SUCCESS` | Resolves geo for this login's IP and the user's previous login's IP via `IGeoLocationProvider`, computes actual Haversine great-circle distance ÷ elapsed time, flags if the implied speed exceeds a configurable threshold | `detection.impossibleTravel.maxSpeedKmh` |
| **IpReputationDetector** | `LOGIN_FAILURE`, `SUSPICIOUS_IP`, `API_ABUSE` | `sourceIp` checked against `IIpReputationProvider`, cache-then-provider via `ReputationCache` | `detection.reputation.cacheTtlSeconds` |
| **DomainReputationDetector** | `SUSPICIOUS_DOMAIN` | `metadata.domain` (defensively normalized — trimmed/lowercased, a full URL reduced to its hostname) checked against `IDomainReputationProvider` | same cache TTL as above |
| **AnomalyDetector** | `LOGIN_SUCCESS`, `LOGIN_FAILURE`, `API_ABUSE` | Transparent statistics, not ML: fixed epoch-aligned hourly buckets of event counts per user-or-IP; z-score of the current (still-accumulating) hour against the mean/stddev of prior *complete* hours | `detection.anomaly.{baselineWindowHours, minSamples, zScoreThreshold}` |

**Brute-force reuse decision**: `loginProtection.service.ts`'s Redis
sliding window (Phase 3) is *not* reused directly here. That mechanism is
purpose-built for the synchronous lockout decision, keyed to auth's own
Redis namespace, and only ever sees failures from the live login
flow — an event ingested via `POST /api/events` would never touch it. The
brute-force detector instead queries `SecurityEvent` rows directly
(reusing the existing indexed `[sourceIp,createdAt]`/`[userId,createdAt]`
queries), which covers both event sources uniformly and doesn't couple
detection availability to auth's Redis keys. The *concept* (N failures in
a window) is reused; the mechanism and config are deliberately decoupled.

**Impossible travel and geo**: `SecurityEvent` has no latitude/longitude
columns (only free-text `geoCountry`/`geoCity`, populated by nothing in
this codebase). Rather than add geo columns to persist "at ingestion
time," the detector resolves geo **on demand** for both IPs via
`IGeoLocationProvider` at detection time — simpler, avoids a schema change
this detector doesn't actually need, and naturally degrades to
`insufficient_data` if either IP can't be resolved, never a false
positive from "different countries" alone. A sub-second elapsed time
between two logins is floored at 1 second before computing speed (avoids
`Infinity`/`NaN`), which still correctly flags two far-apart logins
within the same second as impossible rather than erroring.

**Anomaly methodology, stated plainly**: fixed (not calendar-aligned)
hourly buckets, mean/stddev over prior complete buckets, z-score of the
current bucket. This is deliberately simple and explainable — not a
time-series model. When the baseline has zero variance (a perfectly
constant history), the z-score is mathematically undefined; the detector
always returns `no_finding` in that case rather than dividing by zero or
inventing an anomaly from an arbitrarily large current count.

**Why no raw SQL**: the anomaly detector could bucket hours at the
database level with a parameterized `date_trunc('hour', ...)` aggregate,
but buckets it in application code instead, from a bounded (`take`-capped,
newest-first) query of just the `createdAt` column. Consistent with every
prior phase's choice to avoid raw SQL unless genuinely required — it
isn't here.

### Severity classification (`detection/severityClassifier.ts`)

One function, `classifySeverity(finding): AlertSeverity`, internally
organized as a small `switch` over `ruleId` with independently-readable,
fixed-threshold branches per rule (e.g. brute-force: `>=20` failures →
`CRITICAL`, `>=10` → `HIGH`, else `MEDIUM`). This is **not** a generic
opaque weighted score — each rule's evidence shape and thresholds are
specific to that rule, documented, and unit-tested at every boundary. An
unrecognized `ruleId` (a code/config gap, not evidence of anything) falls
back to `MEDIUM`, deliberately never `CRITICAL`.

### Alert creation & deduplication (`services/alert.service.ts`)

`createAlertFromFinding(finding)`:

1. `classifySeverity(finding)` → `AlertSeverity`.
2. `computeTimeBucket(now, config.detection.dedupeBucketMinutes)` — floors
   the current time to a fixed-size window (default 60 min).
3. `buildDedupeKey(ruleId, finding.dedupeDimensions, bucketStart)` —
   e.g. `BRUTE_FORCE_LOGIN:ip:203.0.113.7:2026-01-01T14:00:00.000Z`.
4. `alertRepository.createWithEvents(...)` — a single Prisma nested write
   that creates the `Alert` and its `AlertEvent` evidence links
   atomically.
5. A `P2002` (unique constraint on `Alert.dedupeKey`) means an equivalent
   alert already exists — the finding's triggering event(s) are still
   associated with it (never silently dropped) rather than the whole
   operation being a bare no-op. See "Alert Deduplication & Evidence
   Association" below (added in the Phase 5 reliability remediation) for
   the full policy.

This is the deduplication strategy end to end: bounded (one alert per
rule+dimension+time-bucket, not per-event), deterministic (the same
finding always produces the same key), and enforced by the database's own
unique constraint rather than an application-level check-then-act race
that two concurrent workers could both pass.

### Alert Deduplication & Evidence Association

*(Added in a Phase 5 reliability remediation, after the architecture gate
flagged that treating a `P2002` dedupe hit as a bare no-op silently lost
the relationship between the new triggering `SecurityEvent` and the
already-existing `Alert` — correct for preventing duplicate alerts, wrong
for investigation: an analyst looking at the alert would see only the
first occurrence's evidence, never the second, third, ... occurrence's.)*

**Required behavior.** If a finding with `dedupeKey = X` already has an
`Alert`, a later finding that computes the same `dedupeKey` must not
create a second `Alert` — but the `SecurityEvent` that triggered it must
still end up linked via `AlertEvent`. One deduplicated alert, all relevant
triggering events attached to it, every time.

**Atomic association under concurrency.** The database's unique
constraint on `Alert.dedupeKey` is the sole authority for "does this alert
already exist," not an application-level check-then-insert:

```
Worker A: createWithEvents(dedupeKey=X, event=E1)  -> succeeds, Alert created
Worker B: createWithEvents(dedupeKey=X, event=E2)  -> P2002 (constraint)
Worker B: findByDedupeKey(X)                       -> finds A's alert
                                                       (guaranteed: Postgres
                                                       only raises the P2002
                                                       once A's transaction
                                                       has committed)
Worker B: attachEvents(alertId, [E2])              -> AlertEvent(alert, E2)
```

Postgres only raises a unique-constraint violation once the conflicting
row's transaction has actually committed (or, if concurrent, blocks the
second `INSERT` until the first resolves) — so by the time Worker B's
`createWithEvents` call throws `P2002`, Worker A's alert is guaranteed to
already be visible to Worker B's subsequent `findByDedupeKey` lookup.
There is no retry loop or extra locking needed for this to be correct.

**`attachEvents` is itself idempotent.** `AlertEvent`'s composite primary
key — `@@id([alertId, eventId])`, present since the original Phase 2
schema — already prevents the same event from being linked to the same
alert twice; `attachEvents` uses `prisma.alertEvent.createMany({...,
skipDuplicates: true})`, which turns what would otherwise be a `P2002` on
that constraint into a silent no-op for just the already-associated
row(s), while still inserting any genuinely new ones in the same call. No
new schema/constraint was needed for this — the existing composite PK
already *is* the "unique constraint on the AlertEvent relationship" a
from-scratch design would have had to add.

**Alert semantics are preserved, never overwritten by a dedupe hit.** The
existing alert's `severity`, `ruleId`, and `createdAt` are left completely
untouched on the reuse path — `attachEvents` only ever inserts `AlertEvent`
rows; nothing in this codebase updates `Alert.severity`/`ruleId` after
creation. Concretely: a later, possibly low-confidence duplicate finding's
own `classifySeverity(...)` result is computed (detectors/the classifier
don't know in advance whether they're about to collide with an existing
alert) and then simply discarded — it is never written anywhere. This is
deliberate policy, not an oversight: a HIGH/CRITICAL alert must never be
quietly downgraded by a later, weaker duplicate signal, and an alert must
never be silently upgraded either without an explicit, documented
severity-merge policy (which this remediation does not introduce — that
would be new scope).

**If no existing alert can be found by dedupeKey after a P2002** (the
lookup returns null — should not happen, since nothing in this codebase
deletes `Alert` rows), the original `P2002` is rethrown rather than
fabricating a result. This is a defensive, should-never-fire branch, not
expected production behavior.

### Background jobs (`jobs/`)

- **`jobs/connection.ts`**: BullMQ requires `maxRetriesPerRequest: null`
  on any connection given to a `Worker` (its blocking commands must not
  have a request-level retry cap — BullMQ throws at construction time
  otherwise). That's incompatible with `utils/redisClient.ts`'s shared
  `redis` singleton, which deliberately *bounds* retries for the rest of
  the app. Each BullMQ `Queue`/`Worker` therefore gets its own connection
  via this factory.
- **`jobs/detectionQueue.ts`**: `enqueueDetectionJob(eventId)` throws on
  failure (changed in the Phase 5 reliability remediation — see "Detection
  Reliability & Dispatch" below) and is called exclusively by
  `jobs/detectionDispatcher.ts`, never directly by application code. The
  job ID is deterministic (`detect-${eventId}`), so a retried or duplicate
  enqueue call collapses into the same BullMQ job — the first of two
  idempotency layers (the second is `Alert.dedupeKey` above). Each
  detection job uses a **single BullMQ attempt** — `DetectionDispatch` is
  the sole retry authority (see below), so there is exactly one bounded
  retry ladder, not two independently-configured ones stacked together.
- **`jobs/detectionDispatcher.ts`**: the durable-dispatch fast path and
  recovery sweep — see "Detection Reliability & Dispatch" below.
- **`jobs/detectionWorker.ts`**: runs in the **same process** as the HTTP
  API this phase (started/stopped alongside it in `server.ts`, drained
  gracefully before the database disconnects on shutdown). A separate
  worker deployment is a reasonable future step (e.g. when Dockerizing)
  but isn't needed to demonstrate the architecture correctly, and no
  Docker/CI work is in this phase's scope. Its job handler is extracted as
  a standalone `processDetectionJob` function (not inline in `new
  Worker(...)`) specifically so it's directly unit-testable.

### Detection Reliability & Dispatch

*(Added in a Phase 5 reliability remediation, after the architecture gate
flagged that the original enqueue-after-persist flow had a window where a
`SecurityEvent` could be durably persisted in Postgres while the BullMQ
job that was supposed to trigger its detection silently failed to enqueue
— e.g. Redis being unavailable at that exact moment — with nothing ever
retrying it. That is a real, permanent loss of detection coverage for a
security-monitoring platform, not an acceptable "best effort.")*

**The guarantee.** Every persisted `SecurityEvent` is eventually eligible
for detection processing, independent of Redis/BullMQ's availability at
the moment the event was created. This is the transactional-outbox
pattern: the durable intent to detect is written to the *same* database,
in the *same* transaction, as the event itself — Postgres, not Redis, is
the source of truth for "does this still need to happen."

**Authoritative lifecycle** (supersedes the simpler diagram earlier in
this section):

```
SecurityEvent + DetectionDispatch[PENDING]   (one atomic Prisma nested write)
        |
        |-- dispatchImmediately (fast path, best-effort, low latency)
        |
        `-- recoverPendingDispatches (periodic sweep — the actual
             durability guarantee; runs regardless of whether the fast
             path above ever ran or succeeded)
                    |
                    v
        claimPending: PENDING -> PROCESSING (atomic conditional UPDATE)
                    |
                    v
        enqueueDetectionJob  ->  BullMQ ("detect-<eventId>", single attempt)
                    |
                    v
        DetectionWorker (processDetectionJob)
                    |
              success or failure
             /              \
   markCompletedByEventId    recordDispatchFailure
   (status: COMPLETED)       (attempts++, backoff, PENDING or FAILED)
                    |
                    v (on a 'finding' outcome only)
        DetectionOrchestrator -> Finding -> SeverityClassifier -> AlertService
                    |
                    v
        Alert (created, or reused + AlertEvent attached — see "Alert
        Deduplication & Evidence Association" above)
```

**Schema** (`DetectionDispatch`, migration
`20260922180000_add_detection_dispatch`):

| Field | Purpose |
|---|---|
| `eventId` (`@unique`, FK to `SecurityEvent`, `onDelete: Cascade`) | One dispatch record per event. `Cascade` (not `SetNull`/`Restrict` like `SecurityEvent`'s other relations) because this row is purely operational/derived — it tracks whether detection ran for its event and has no independent meaning without it, unlike an `AlertEvent` link, which is cited as *evidence*. |
| `status` (`DetectionDispatchStatus`: `PENDING \| PROCESSING \| COMPLETED \| FAILED`) | The whole state machine, deliberately just these four states — matching the brief's own enumeration rather than adding a fifth "queued but not yet started" state, which would need distinguishing "in BullMQ's queue" from "a worker is actively running it," a distinction this design doesn't need. |
| `attempts` (`Int`) | The **sole** retry counter — shared by every failure path (see below). Independent of BullMQ's own per-job attempt count, which is fixed at 1. |
| `availableAt` | When the row next becomes eligible for a dispatch attempt — `now()` on creation, pushed forward by exponential backoff on each failure. |
| `processedAt` | Set only on success. |
| `lastError` | Truncated to 500 characters at the application layer before writing (`detectionDispatch.repository.ts`'s `truncateError`) — never an unbounded stack trace in a `TEXT` column. |

Indexed on `[status, availableAt]` — this single composite index serves
both of the dispatcher's core queries (due `PENDING` rows, and stale
`PROCESSING` rows, both filtering on `status` first).

*(Phase 11 note: the queue name (`jobs/detectionQueue.ts`'s
`DETECTION_QUEUE_NAME`) and the per-job custom ID above were originally
`sentinelx:detection` and `detect:<eventId>` — BullMQ rejects a colon
anywhere in either (`"Queue name cannot contain :"` /
`"Custom Id cannot contain :"`, since it uses colons itself to build a
job's Redis key namespace), which crashed startup and, separately, threw
on every dispatch attempt. Neither was ever exercised by the test suite,
since it mocks BullMQ's `Queue`/`Worker` classes entirely rather than
constructing real ones — this was only found once a real Docker
Postgres/Redis/BullMQ stack existed to test against, in Phase 11. Both
now use a hyphen.)*

**Transactional guarantee.** `securityEventRepository.create()` performs
one Prisma `create` call with a nested `detectionDispatch: { create: {} }`
and `include: { detectionDispatch: true }` — not two separate calls
wrapped in a manual `$transaction`. Prisma's nested writes are atomic by
construction: either both rows exist, or (if anything fails) neither
does. This is deliberately the *simplest* way to get the atomicity
guarantee right — there is no separate transaction-boundary code to get
wrong, and no way for application logic to accidentally create one row
without the other.

**Dispatcher / recovery** (`jobs/detectionDispatcher.ts`):

- `dispatchImmediately(dispatch)` — called right after the creating
  transaction commits (from `securityEvent.service.ts`). A low-latency
  optimization only, never the durability guarantee itself: it never
  throws, and its failure just leaves the row `PENDING` for the sweep
  below to pick up on its own schedule.
- `recoverPendingDispatches()` — the actual guarantee. Runs on a simple
  in-process interval (`startDetectionDispatcher`, default every 5s,
  `config.detection.dispatch.pollIntervalMs`), overlap-safe (a tick is
  skipped if the previous sweep is still running). Each sweep, bounded by
  `config.detection.dispatch.batchSize` (a batch, not an unbounded scan):
  1. Reclaims `PROCESSING` rows that haven't been updated in longer than
     `config.detection.dispatch.staleProcessingMs` (default 5 min) — the
     case where a job was accepted into BullMQ but then lost (e.g. Redis
     lost its data, or the process holding it crashed in a way BullMQ's
     own stalled-job detection didn't catch). Reclaiming goes through the
     *same* bounded-retry accounting as any other failure (see below) —
     it does not get its own separate, uncounted retry budget, which
     would otherwise be a real path to an infinite reclaim loop.
  2. Attempts every `PENDING` row that is now due.
- **Idempotent claiming**: both the fast path and the sweep call the same
  `attemptDispatch`, which starts with `detectionDispatchRepository
  .claimPending(id)` — a conditional `UPDATE ... WHERE id = ? AND status =
  'PENDING'`, not a `SELECT` followed by an `UPDATE`. Postgres serializes
  concurrent `UPDATE`s against the same row, so at most one caller ever
  observes `count > 0` for a given row — this is what makes it safe for
  the same dispatch record to be "encountered multiple times" (by design,
  since the fast path and the sweep both look at it): the loser of the
  claim simply returns without enqueuing anything.
- The symmetric case — reclaiming a row out of `PROCESSING` — uses
  `rescheduleIfStillProcessing`, the same conditional-`UPDATE` pattern in
  the other direction, guarding against clobbering a row that legitimately
  completed in the narrow window between the staleness query and the
  reclaim's write.

**Retry / backoff — one ladder.** `recordDispatchFailure` is the single
place attempts are incremented and checked against
`config.detection.dispatch.maxAttempts` (default 5), used by *every*
failure path: an enqueue failure (fast path or sweep), a worker job
failure, and a stale-`PROCESSING` reclaim. Backoff is exponential —
`baseBackoffMs * 2^(attempts-1)`, capped at `maxBackoffMs` (defaults
2s/60s) — and bounded: once `attempts >= maxAttempts`, the row transitions
to `FAILED` and **stays there**. It is never deleted, and an
`ERROR`-level log line is emitted (`'Detection dispatch permanently failed
after exhausting retries'`) — a permanently-failed dispatch remains
visible to whoever has database/log access, rather than silently
disappearing along with the fact that its event never got analyzed.

*(Phase 11 note: `computeFailureOutcome`'s return value carries a
`permanent: boolean` field used only by `logFailureOutcome`'s own
error-vs-warn branching — not a real `DetectionDispatch` column. The two
call sites (`recordDispatchFailure`, `reclaimStaleDispatch`) originally
passed that whole object straight into `detectionDispatchRepository
.reschedule`/`rescheduleIfStillProcessing`, and Prisma's real client
rejects an update with an unrecognized field
(`PrismaClientValidationError: Unknown argument 'permanent'`) — turning
every recorded dispatch failure into a second failure. Invisible under
the mocked repository the unit tests use; found live in Phase 11 while
investigating the queue-naming crash above, in the same log line. Both
call sites now destructure only the four real fields before calling the
repository.)*

**Idempotency of the worker itself.** `processDetectionJob` marks the
dispatch `COMPLETED` (by `eventId`, an `UPDATE` — never an insert) after
`runDetectionForEvent` succeeds, or looks the dispatch row up and calls
`recordDispatchFailure` if it throws. Running the same job twice (e.g. a
reclaimed-stale row whose original attempt actually still completes
moments later) is harmless: both `markCompletedByEventId` calls target
the same unique row, and `runDetectionForEvent`'s own downstream effects
are independently idempotent regardless (BullMQ's deterministic job ID,
`Alert.dedupeKey`, and — as of this remediation — `attachEvents`'s
`skipDuplicates`).

**Startup/shutdown**, integrated into the existing sequence in `server.ts`:

```
Startup:  connectDatabase -> connectRedis -> startDetectionWorker -> startDetectionDispatcher
Shutdown: stopDetectionDispatcher -> stopDetectionWorker (drains in-flight jobs)
             -> closeDetectionQueue -> disconnectDatabase -> disconnectRedis
```

The dispatcher is stopped *before* the worker so it stops claiming new
work while the worker is still draining what it already has; everything
downstream (queue, database, Redis) is only torn down once nothing is
still using it. If Postgres/Redis are unreachable at startup, the
existing fail-fast behavior (`logger.fatal` + `process.exit(1)`, before
`startDetectionWorker`/`startDetectionDispatcher` are ever reached) is
unchanged — this remediation doesn't touch that path at all.

**The dispatch hook** (updated from Phase 5): `securityEvent.service.ts`'s
`recordSecurityEvent` (internal/trusted writer) and `createEvent`
(API-facing writer) both call `securityEventRepository.create()` (which
now persists the `DetectionDispatch` row atomically) and then
`dispatchImmediately(event.detectionDispatch)`. This remains the "reusable
hook for internally generated events" from Phase 5 — auth.service.ts's
five existing call sites still automatically get durable detection
coverage without any of them changing.

### Threat intelligence adapters (`integrations/`)

`IIpReputationProvider`, `IDomainReputationProvider`, `IGeoLocationProvider`
— small interfaces returning a `NormalizedReputationResult`
(`malicious`, `confidence` 0-100, `categories`, `provider`, `checkedAt`)
or a `GeoLocation | null`. Domain reputation and geolocation ship only
deterministic mock implementations; IP reputation additionally has a real,
production-ready adapter (below) that is inactive by default:

- **Never `Math.random()`** — verdicts for known test-fixture
  subjects (specific RFC 5737 TEST-NET-2 addresses, specific
  `*.example` domains) are hardcoded; anything else falls back to an
  FNV-1a hash of the input, so *every* input has a stable, reproducible
  verdict, not just the documented fixtures.
- Private/reserved IPs (RFC 1918, loopback, link-local — IPv4 and IPv6)
  are always benign/unresolvable, never flagged.
- `MockGeoLocationProvider` resolves against a small set of real-world
  city anchors (deterministically selected by hash, with two explicit
  named fixtures for constructing a clear NY↔Tokyo impossible-travel
  scenario in tests) plus small deterministic jitter — never (0, 0), and
  a private IP resolves to `null`, not a fabricated location.
- A real provider plugs in purely by implementing the same interface and
  swapping which instance a detector is constructed with — every detector
  takes its provider via constructor injection, specifically so this swap
  needs zero detector-code changes. `IpReputationDetector`'s default now
  comes from `getIpReputationProvider()` rather than the mock directly (see
  below); `IDomainReputationProvider`/`IGeoLocationProvider` still default
  straight to their mocks — the identical pattern applies whenever a real
  domain-reputation or geolocation provider is added.

#### Threat Intelligence Provider Configuration

`integrations/abuseIpDb.provider.ts`'s `AbuseIpDbProvider` implements
`IIpReputationProvider` against AbuseIPDB's real `v2/check` API: a 5s
default timeout (`ABUSEIPDB_TIMEOUT_MS`) via `AbortController`, a fixed
malicious-score cutoff (50, AbuseIPDB's own 0-100 confidence scale), and
every non-2xx/timeout/network failure thrown rather than swallowed — which
`IpReputationDetector`'s existing try/catch already turns into
`provider_unavailable`, the same graceful-degradation path a mock failure
would take (see "Failure handling" below). It never constructs a URL from
caller input: the endpoint is a fixed string literal, and the subject is
both validated as a syntactic IP (`node:net`'s `isIP`, rejecting anything
else *before* any network call) and sent only as a query-parameter value,
never as part of a host/path — there is no way to turn this into a
request against an arbitrary internal URL.

`integrations/ipReputation.provider.ts`'s `getIpReputationProvider()` is
the single switch between mock and real: it returns the `AbuseIpDbProvider`
when `ABUSEIPDB_API_KEY` is set in the environment, otherwise the
deterministic mock — zero other code changes either way. **No API key is
configured in this project's own `.env`/deployment**, so the mock is what
actually runs; the real adapter is implemented, unit-tested (mocked
`fetch`, see `tests/unit/abuseIpDb.provider.test.ts`), and ready to
activate, but has not been exercised against AbuseIPDB's live API in this
environment — get a free key at https://www.abuseipdb.com/account/api and
set `ABUSEIPDB_API_KEY` to turn it on.

**Caching** (`detection/reputationLookup.ts`, shared by both reputation
detectors): checks `ReputationCache` first (`@@unique([subject,
subjectType])` is the lookup key); on a miss, calls the provider and
upserts the result with a configurable TTL. A cache **write** failure is
logged and swallowed — the check result from the provider is still valid
evidence even if persisting it fails, so a caching hiccup must not become
a lost detection. A provider **call** failure is not swallowed here; it
propagates to the detector, which reports `provider_unavailable`.

### Failure handling (security-critical policy)

Restated because it's load-bearing: nowhere in this pipeline does a
failure — a detector throwing, a provider being unreachable, insufficient
history to evaluate a rule, or (as of the Phase 5 reliability remediation)
Redis/BullMQ being unavailable at any point — get silently upgraded into a
positive finding, get silently escalated in severity, or get silently
*lost*. Concretely, mapped to the five failure categories this system
distinguishes:

| Failure | What happens |
|---|---|
| A. `SecurityEvent` persistence itself fails | The event is not considered persisted — `recordSecurityEvent` logs and swallows (its caller's own action already happened and must not fail because of this); `createEvent` throws, so the API caller gets an honest error rather than a false 201. Nothing to detect, because nothing was recorded. |
| B. Dispatch enqueue fails (Redis unreachable) | The durable `DetectionDispatch` row — already committed in the same transaction as the event — simply stays `PENDING` (or cycles through bounded retries). `recoverPendingDispatches` guarantees it is retried later; the event is never silently dropped from detection. |
| C. A detector throws | Isolated per-detector by `runDetectionForEvent`'s `try/catch` — never treated as a finding, never prevents sibling detectors from running, never erases the triggering event or any other detector's result. |
| D. A threat-intelligence provider is unreachable | Reported as `provider_unavailable`, a status distinct from both `finding` and `no_finding` — never treated as "malicious," never treated as "clean." |
| E. Alert persistence fails | A non-`P2002` error from `createWithEvents` propagates out of `createAlertFromFinding`, up through the worker's `processDetectionJob`, into `recordDispatchFailure` — retried via the same bounded-retry ladder as any other dispatch failure (see "Detection Reliability & Dispatch" above), not silently dropped. A `P2002` specifically is the expected dedupe-hit path, not a failure. |

Additional standing guarantees from Phase 5, unchanged by this
remediation:

- `SeverityClassifier`'s unrecognized-rule fallback is `MEDIUM`, not
  `CRITICAL`.
- A reputation cache **write** failure is best-effort/logged — the
  provider's check result is still valid evidence even if caching it
  fails, so a caching hiccup must not become a lost detection.

### Configuration surface

All detector thresholds, windows, cache TTL, dedupe bucket size, worker
concurrency, and dispatch retry/backoff/poll-interval/batch-size settings
are `DETECTION_*` environment variables validated in `config/env.ts` and
namespaced under `config.detection.*` (dispatch-specific ones under
`config.detection.dispatch.*`) — no magic numbers inside detector or
dispatcher logic. See `.env.example` for the full list with defaults.

### Explicitly not built in this phase

Frontend dashboard/UI; incident management; a full alert-management API
(list/assign/status-transition endpoints — `Alert` rows exist and are
queryable only via Prisma/tests right now, not via HTTP); Docker/CI
changes. `Alert.assignedToId` is left `null` by the detection engine —
assignment is Phase 6's concern.

## Alert Management & Incident Response

Phase 6 turns the `Alert`/`Incident`/`IncidentNote` rows Phase 5's
detection engine (and, for incidents, an analyst directly) creates into a
full triage and investigation workflow: search, detail, status
transitions, assignment, promotion of an alert into an incident, and an
append-only investigation timeline — all behind the existing
`requireAuth`/`requireRole` middleware, with every state-changing action
audited. No frontend, dashboard, or Docker/CI work is in this phase's
scope; `Alert`/`Incident` rows are reachable only via the HTTP API and
Prisma/tests below.

### Authorization matrix

| Action | ADMIN | ANALYST | VIEWER |
|---|---|---|---|
| Search / view alerts, incidents | ✅ | ✅ | ✅ |
| Change alert status | ✅ | ✅ | ❌ |
| Assign / unassign alerts | ✅ | ✅ | ❌ |
| Promote an alert to an incident | ✅ | ✅ | ❌ |
| Create an incident directly | ✅ | ✅ | ❌ |
| Change incident status | ✅ | ✅ | ❌ |
| Reopen a **CLOSED** incident (`CLOSED -> INVESTIGATING`) | ✅ | ❌ | ❌ |
| Assign / unassign incidents | ✅ | ✅ | ❌ |
| Add an investigation note | ✅ | ✅ | ❌ |

Enforced in two layers, matching this project's established pattern: the
route-level baseline (`requireRole('ADMIN', 'ANALYST')` vs. all three
roles for reads) rejects VIEWER outright before a request reaches a
controller; the one exception that depends on more than "which role" —
reopening a closed incident — is a service-layer check
(`incident.service.ts`), because it depends on *both* the actor's role
*and* the specific transition being attempted, which `requireRole` alone
cannot express. Both layers reject with a clear, typed error (403
`AuthorizationError`), never a silent no-op.

### Alert state machine

`AlertStatus`: `OPEN | ACKNOWLEDGED | RESOLVED | FALSE_POSITIVE`.

| From | To | Notes |
|---|---|---|
| OPEN | ACKNOWLEDGED, RESOLVED, FALSE_POSITIVE | |
| ACKNOWLEDGED | OPEN, RESOLVED, FALSE_POSITIVE | |
| RESOLVED | *(none — terminal)* | |
| FALSE_POSITIVE | *(none — terminal)* | |

RESOLVED and FALSE_POSITIVE are terminal **by design**, with no admin
override: a recurring pattern produces a *new* `Alert` row rather than
reopening an old one (Phase 5's dedup key is bucketed by time window —
see "Alert creation & deduplication" above), so there is no legitimate
"reopen" use case to support. Both ADMIN and ANALYST may perform every
legal transition; VIEWER may perform none. `Alert.resolvedAt` is stamped
only on entering `RESOLVED` specifically — not `FALSE_POSITIVE`, a
meaningfully different outcome (never actually resolved; determined not
to be a real issue) that this one timestamp field was never meant to
represent.

Enforced by `alert.service.ts`'s `isLegalAlertTransition` (a fixed lookup
table, not "does the database enum allow this value") plus a **conditional
UPDATE** — see "Concurrency guarantees" below — never a blind
read-validate-write.

### Incident state machine

`IncidentStatus`: `OPEN | INVESTIGATING | CONTAINED | RESOLVED | CLOSED`.

Deliberately **not** a straight line
(OPEN→INVESTIGATING→CONTAINED→RESOLVED→CLOSED), per real analyst
workflows:

| From | To | Who |
|---|---|---|
| OPEN | INVESTIGATING, RESOLVED, CLOSED | ADMIN, ANALYST |
| INVESTIGATING | OPEN, CONTAINED, RESOLVED, CLOSED | ADMIN, ANALYST |
| CONTAINED | INVESTIGATING, RESOLVED, CLOSED | ADMIN, ANALYST |
| RESOLVED | INVESTIGATING, CLOSED | ADMIN, ANALYST |
| CLOSED | INVESTIGATING | **ADMIN only** |

Rationale for the non-obvious parts:

- **OPEN cannot jump straight to CONTAINED.** Claiming a threat is
  "contained" implies at least some investigation happened first — OPEN
  must pass through INVESTIGATING on the way.
- **Every non-CLOSED state can close directly.** A mistakenly-opened
  incident, or one immediately identified as a duplicate, shouldn't
  require walking a full lifecycle just to close it.
- **RESOLVED can leave toward INVESTIGATING or CLOSED, never straight
  back to OPEN.** Reopening a resolved incident should always mean
  *actively investigating why*, not dumping it back in the untriaged OPEN
  queue with no context.
- **CLOSED is analyst-terminal, admin-reversible.** Reopening closed
  investigation history is a deliberate, elevated action — routine
  analysts shouldn't casually reopen closed history — so it requires
  ADMIN specifically, checked in the service layer (see the authorization
  matrix above).

`Incident.resolvedAt` is stamped on entering RESOLVED and **cleared**
(set back to `null`) on leaving it — unlike `Alert.resolvedAt`, this can
actually happen (`RESOLVED -> INVESTIGATING` and `RESOLVED -> CLOSED` are
both legal), so the field must not keep stale data once the incident is
no longer resolved.

### Assignment

Alerts and incidents share one policy (`assignAlert`/`assignIncident` in
their respective services): `PATCH .../assign` takes `{ userId }`, where
`userId: null` is the explicit, documented unassignment representation —
chosen over a separate endpoint or an "unassign" boolean so there is
exactly one small, self-describing body shape for the whole concern. A
non-null target is verified, freshly, against the database on every call:

1. The user must exist (`ValidationError` if not — not a 404, since the
   *alert/incident* being modified does exist; the problem is with the
   request body).
2. The user must be `isActive`.
3. The user's role must be `ADMIN` or `ANALYST` — never `VIEWER`.

The client's own claim about who they are, or about the target user's
role, is never trusted for this — `assignAlert`/`assignIncident` always
re-read the target's real `User` row. Every assignment and unassignment
writes an audit entry (`alert.assigned` / `alert.unassigned` /
`incident.assigned` / `incident.unassigned`) with both the previous and
new assignee id.

### Promotion (`POST /api/alerts/:id/promote-to-incident`)

Conceptually: `Alert → Incident`, via the existing `IncidentAlert` join
row — not a duplicate copy of the alert's data drifting independently.

**Preconditions.** Rejected outright (`InvalidStateTransitionError`, 409)
for an alert already `RESOLVED` or `FALSE_POSITIVE` — opening a full
incident investigation for something already marked resolved or not-real
doesn't make sense.

**Idempotency.** An already-promoted alert returns its existing incident
(`incidentCreated: false`, HTTP 200) rather than creating a duplicate; a
first promotion creates a new one (`incidentCreated: true`, HTTP 201).
`incidentRepository.findByAlertId` — a single indexed lookup by
`IncidentAlert.alertId`, which is that table's primary key as of this
phase (see "Database changes" below) — is the idempotency check.

**Concurrency.** Race-safe under two simultaneous promotion requests for
the *same* alert via the identical pattern already proven for
`Alert.dedupeKey` in `createAlertFromFinding` (Phase 5): the database's
unique constraint is the sole authority, not an application-level
check-then-create.

```
Request A: findByAlertId(alert) -> null -> createWithAlert(...) succeeds
Request B: findByAlertId(alert) -> null (raced A before it committed)
           -> createWithAlert(...) -> P2002 on IncidentAlert.alertId
           -> findByAlertId(alert) -> A's now-committed row (Postgres only
              raises the P2002 once the winner's transaction has actually
              committed, so this lookup is guaranteed to find it)
           -> returns A's incident, incidentCreated: false
```

Result: exactly one `Incident`, exactly one `IncidentAlert` row — never
two incidents for the same alert. `incidentRepository.createWithAlert`
creates the `Incident` and its one `IncidentAlert` link in a single nested
Prisma write (atomic by construction — the same pattern as
`Alert`+`AlertEvent` in Phase 5), so there is no window where an orphan
`Incident` (created but never linked) could exist.

**Alert/incident status interaction — documented, not invented silently.**
On a successful promotion (new or idempotent-reused), if the alert's
status is `OPEN`, it is auto-transitioned to `ACKNOWLEDGED` — through the
real `isLegalAlertTransition`-checked conditional update, not a
side-channel write — because promoting an alert is itself strong evidence
someone has looked at it. This is **one-directional and one-time**:
nothing about the incident's status is ever derived from the alert's
status again afterward, and nothing about the alert's status is derived
from the incident's status at all. Changing the incident's status later
never touches the alert, and vice versa — no recursive mutation between
the two.

Both `alert.promoted_to_incident` and (only when a *new* incident was
actually created) `incident.created` are audited.

### Incident notes

`POST /api/incidents/:id/notes` — append-only investigation records.
`content` is the only client-controlled field (`.strict()` rejects
`authorId`/`createdAt`/`id` outright, the same policy as every other
client-authorship boundary in this codebase); the authenticated caller is
always the author, read from the verified JWT, never the request body.
Content is trimmed, then must be non-empty (so whitespace-only input,
which trims to empty, is rejected) and bounded to 10,000 characters.

**No edit or delete endpoint exists for notes, by design** — the
repository layer (`incidentNote.repository.ts`) doesn't expose an update
or delete method at all, rather than exposing one and relying on the
service layer to refuse. Investigation notes are historical record; if
editing/deleting ever becomes a real product requirement, it should be a
deliberate, separately-designed feature (almost certainly with its own
audit trail of *what changed*), not an oversight patched in later.

### Concurrency guarantees

**Status transitions** (`updateStatusConditional` on both
`alertRepository` and `incidentRepository`): a conditional
`UPDATE ... WHERE id = ? AND status = ?`, not a separate
read-then-validate-then-write. The service layer reads the current
status, validates the transition against the state machine, then issues
the conditional update using *that same status* as the condition. If
another request changed the status in between, the UPDATE matches zero
rows — detected via the returned row count — and the service throws
`ConflictError` (409) rather than silently overwriting whatever the other
request decided. This is the same "database constraint/conditional write
is the authority, not application-level check-then-act" principle used
throughout this project (Phase 5's `DetectionDispatch.claimPending`,
`Alert.dedupeKey`), applied to a two-state (not two-row) race.

**Promotion**: see above — a unique-constraint-backed create, not a
conditional update, since the question is "does this incident exist yet"
rather than "is this the current version of an existing row."

**Assignment**: deliberately *not* concurrency-guarded the same way — the
last write wins under simultaneous assignment requests. Unlike a status
transition, there is no "illegal transition" concept for assignment (any
active ADMIN/ANALYST can be assigned regardless of the previous assignee),
so a benign last-write-wins is an acceptable, explicitly-scoped choice
here, not an oversight.

### Database changes

- `IncidentAlert`'s primary key changed from the composite
  `(incidentId, alertId)` to `alertId` alone — the structural expression
  of "an alert belongs to at most one incident," which is what makes
  promotion idempotency ("return *the* existing incident") well-defined
  and what the P2002-as-authority concurrency pattern above needs to
  exist at the database level. A new `@@index([incidentId])` replaces the
  indexing the old composite key incidentally provided for "all alerts on
  this incident" (the actual query `getIncidentById` performs).
- `Alert.assignedToId`'s index was upgraded to `[assignedToId, createdAt]`
  (the alert-search API filters by assignee and sorts by createdAt in the
  same query); a new `[sourceIp, createdAt]` index was added (a real,
  newly-supported search filter, not speculative) — see
  docs/database-schema.md.
- `Incident.assignedToId`'s index was upgraded the same way; a new
  `[createdById, createdAt]` index was added for the "incidents created by
  this analyst" search filter.

No other schema changes were needed — `AlertEvent`'s existing composite
primary key already prevents duplicate evidence associations (Phase 5),
and every other Phase 6 query is served by an index already in place.

### API surface (Phase 6)

| Endpoint | Roles | Notes |
|---|---|---|
| `GET /api/alerts` | ADMIN, ANALYST, VIEWER | Bounded search — see filters below |
| `GET /api/alerts/:id` | ADMIN, ANALYST, VIEWER | Includes triggering events + incident, if promoted |
| `PATCH /api/alerts/:id/status` | ADMIN, ANALYST | State-machine + conditional-update enforced |
| `PATCH /api/alerts/:id/assign` | ADMIN, ANALYST | `userId: null` unassigns |
| `POST /api/alerts/:id/promote-to-incident` | ADMIN, ANALYST | Idempotent, race-safe |
| `GET /api/incidents` | ADMIN, ANALYST, VIEWER | Bounded search |
| `GET /api/incidents/:id` | ADMIN, ANALYST, VIEWER | Alerts (+ their events) and notes, one query |
| `POST /api/incidents` | ADMIN, ANALYST | Direct creation, not alert-linked |
| `PATCH /api/incidents/:id/status` | ADMIN, ANALYST (CLOSED→INVESTIGATING: ADMIN only) | |
| `PATCH /api/incidents/:id/assign` | ADMIN, ANALYST | Same policy as alert assignment |
| `POST /api/incidents/:id/notes` | ADMIN, ANALYST | Append-only |

**Search filters** — strict allowlists, no arbitrary metadata filtering,
no client-controlled sort (always `createdAt DESC`, the same policy as
Phase 4's event search), bounded pagination (default limit 50, max 100):

- Alerts: `status`, `severity`, `ruleId`, `sourceIp`, `assignedToId`,
  `startDate`/`endDate`.
- Incidents: `status`, `assignedToId`, `createdById`, `startDate`/`endDate`.

### Audit actions (Phase 6)

Centralized in `services/audit.service.ts`'s `AuditAction`, the same
pattern established in Phase 3: `alert.status.changed`, `alert.assigned`,
`alert.unassigned`, `alert.promoted_to_incident`, `incident.created`,
`incident.status.changed`, `incident.assigned`, `incident.unassigned`,
`incident.note.added`, `incident.alert.attached`.

Promotion writes **two** audit rows for what is conceptually one event,
deliberately: `alert.promoted_to_incident` (`resourceType: 'Alert'`,
`resourceId: <alertId>`) and `incident.alert.attached`
(`resourceType: 'Incident'`, `resourceId: <incidentId>`). This isn't
redundant — `AuditLog`'s own `[resourceType, resourceId]` index means
"this alert's audit trail" and "this incident's audit trail" are two
different queries, and each needs its own row with its own `resourceId`
to show up in the right one.

## Audit Log Query API

`AuditLog` has been written to since Phase 3 (every auth, alert, and
incident action already calls `recordAuditLog`), but until this Phase 6
remediation there was no way to read it back short of a manual database
query. `GET /api/audit-logs` is the read side of that existing,
untouched write path — no second audit model, no duplicated write logic,
no change to any of the 17 existing `recordAuditLog` call sites.

**Append-only, ADMIN-only.** There is no `POST`/`PATCH`/`DELETE` — audit
records are never created or modified through this API, only through
`recordAuditLog` from the action that's actually happening. The whole
router is gated `requireAuth` + `requireRole('ADMIN')` (`routes/auditLog.routes.ts`),
the same pattern as `/api/users`: ANALYST and VIEWER both receive 403,
unauthenticated requests receive 401. `services/auditLog.service.ts`
deliberately does not re-check the role itself — the route-level
middleware is the single source of truth for this endpoint's
authorization, so there is nothing to keep in sync.

**Filters** (`validators/auditLog.validators.ts`), all optional and
combinable: `action` (checked against an allowlist *derived from*
`AuditAction`'s values, so a filter can never accept a string the system
doesn't actually emit), `resourceType` (bounded string — no shared enum
exists for it, since every write call site passes its own literal),
`resourceId`/`actorId` (UUID), and `startDate`/`endDate` (ISO 8601 with an
explicit offset, `startDate` rejected if after `endDate`). Unknown query
fields are rejected outright (`.strict()`) — there is no arbitrary
metadata filtering and no client-controlled sort; results are always
`createdAt DESC`. Pagination follows the project-wide convention: `page`/
`limit` (default 50, max 100), response shape
`{success, data, pagination: {page, limit, total, totalPages}}`.

**Safe actor representation.** Each row's `actor` is
`{id, email, name, role}` — never `passwordHash` or any other `User`
field. Unlike the `PersonSummary` shape used for Alert/Incident assignees
(`{id, name, email}`, visible to ANALYST and VIEWER too), this one
includes `role`: because the endpoint itself is already ADMIN-only,
knowing whether an action was taken by an ADMIN or an ANALYST is
investigative context, not an extra disclosure to a lower-trust caller.
`actor` is `null` when the acting user has since been deleted
(`onDelete: SetNull` — the log row deliberately survives).

**Metadata is returned as-is.** It's part of the investigation record,
not something to silently redact. As part of this remediation, all 18
existing `recordAuditLog` call sites (auth: 8 — register/login-success/
login-failure/lockout/logout/refresh-rotation/refresh-reuse-detected;
alert: 6 — status/assign/promote/auto-acknowledge; incident: 4 —
status/assign/note) were individually reviewed, including the detector
`evidence` objects that flow into alert-promotion metadata, to confirm
none of them ever puts a password, token hash, cookie, or `Authorization`
header into `metadata` — every value is a count, threshold, id, IP,
timestamp, or similar investigative fact. The review found no problem to
fix, so none of the existing writers were changed.

**Relationship to alert/incident audit events.** Promotion's two-row
write (see "Audit actions" above) means `GET /api/audit-logs?resourceType=Alert&resourceId=<id>`
and `GET /api/audit-logs?resourceType=Incident&resourceId=<id>` are both
independently queryable through this same endpoint — no special-casing
needed, the existing `[resourceType, resourceId]` index already serves
both.

## Dashboard Aggregation & Metric Definitions

A read-only analytics layer over data every earlier phase already writes
(`SecurityEvent`, `Alert`, `Incident`) — it introduces no new write path,
no new business logic, and no duplication of detection/alert/incident
logic. `repositories/dashboard.repository.ts` (database aggregation only)
→ `services/dashboard.service.ts` (range/interval resolution, metric
definitions, DTO shaping, zero-fill) → `controllers/dashboard.controller.ts`
(no Prisma, no business logic) → `routes/dashboard.routes.ts`
(`requireAuth` + `requireRole('ADMIN','ANALYST','VIEWER')` — every role
reads the same data; this is a SOC surface, not an administrative one).
Five endpoints, each independently cacheable/testable — no
`GET /api/dashboard` "return everything" endpoint.

### Time-range contract

Every endpoint accepts optional `startDate`/`endDate` (ISO 8601,
explicit UTC/offset required — same `z.string().datetime({offset:true})`
convention as every other date filter in this codebase). Resolution
(`dashboard.service.ts`'s `resolveDateRange`):

| Client sends | Resolved range |
|---|---|
| neither | last 24 hours, ending now |
| only `startDate` | `startDate` through now |
| only `endDate` | the 24 hours ending at `endDate` |
| both | exactly as given |

The maximum-range cap (`DASHBOARD_MAX_RANGE_DAYS`, default 90 days) is
enforced **after** resolution, not in the Zod validator — a validator only
sees what the client actually sent, so it can reject `startDate > endDate`
when both are given, but it can't see that a lone `startDate` far enough
in the past would otherwise resolve, via the endDate-defaults-to-now
rule, into an unbounded scan. Only the service, after resolving defaults,
sees the final range — so it's the sole, authoritative enforcement point
(the validator deliberately does not duplicate a weaker, partial copy of
the same check, the same reasoning `auditLog.service.ts` already applies
to not duplicating the route layer's RBAC check). All timestamps are UTC
throughout — see "Timezone semantics" below.

### Summary (`GET /api/dashboard/summary`)

| Metric | Source | Filter | Time semantics |
|---|---|---|---|
| `totalEvents` | `SecurityEvent` | none | count where `createdAt` is within range |
| `failedLogins` | `SecurityEvent` | `type = LOGIN_FAILURE` | within range |
| `criticalAlerts` | `Alert` | `severity = CRITICAL` | within range (by `createdAt`) |
| `resolvedAlerts` | `Alert` | `status = RESOLVED` | within range (by `createdAt` — see below) |
| `openAlerts` | `Alert` | `status = OPEN` | **not** range-bound — current snapshot |
| `activeIncidents` | `Incident` | `status IN (OPEN, INVESTIGATING, CONTAINED)` | **not** range-bound — current snapshot |
| `suspiciousIps` | `SecurityEvent` | `type IN` the suspicious set below | within range, `DISTINCT sourceIp` |

Two deliberate exceptions to "every metric is tied to the requested
range":

- **`openAlerts`/`activeIncidents` are current-state snapshots.**
  Outstanding work doesn't stop being outstanding just because the alert
  or incident was *created* before the requested window — an analyst
  looking at "last 24 hours" still needs to see a critical alert that's
  been open for three days. Counted by current `status` alone, with no
  `createdAt` filter at all.
- **`resolvedAlerts` counts alerts *created* within the range that are
  currently `RESOLVED`** — a completion-rate metric ("of what came in
  during this window, how much has since been resolved"), filtered by
  `createdAt` like every other range-bound metric — **not** "resolved
  during this window," which would require filtering by `resolvedAt`
  instead. `resolvedAt` has no index anywhere in this schema (every other
  range filter in the whole codebase is `createdAt`-based), and
  `status = RESOLVED AND createdAt` already reuses the existing
  `[status, createdAt]` index perfectly. This tradeoff — a throughput-by-
  creation-date metric instead of a throughput-by-resolution-date one —
  is the reason a new index wasn't needed for this metric at all.

**`suspiciousIps`** is deliberately *not* "every event's sourceIp." It
counts distinct `sourceIp` values behind a fixed, documented subset of
`EventType` (`SUSPICIOUS_EVENT_TYPES` in `dashboard.service.ts`):
`MULTIPLE_FAILED_LOGINS`, `SUSPICIOUS_IP`, `SUSPICIOUS_DOMAIN`,
`UNUSUAL_ACCESS`, `API_ABUSE`, `RATE_LIMIT_TRIGGERED`. Excluded:
`LOGIN_SUCCESS`/`LOGIN_FAILURE` (routine auth traffic — the raw signal
brute-force/suspicious-login detection *consumes*, not suspicion itself)
and `PRIVILEGE_CHANGE` (an account-change event, not a network/IP-behavior
signal).

### Trends (`GET /api/dashboard/trends`)

Time-bucketed counts (`eventCount`, `alertCount`, `incidentCount`,
`failedLoginCount`) per bucket. `interval` is `hour` or `day`; when
omitted, it's chosen automatically from the resolved range — `<=48h`
selects hourly (covering the documented "last 24 hours -> hourly" default
case with headroom), anything wider selects daily. Every bucket in the
range appears in the response even with no matching rows (zero-filled) —
a quiet period is a real zero, not a gap a chart would misrender.

**Bucket-count limit.** `DASHBOARD_TRENDS_MAX_BUCKETS` (default 500) caps
`ceil(rangeMs / intervalMs)`; a request that would produce more points
(e.g. hourly buckets over a 90-day range) is rejected with 400 rather
than silently returning thousands of points. Since daily buckets over the
full 90-day max range is only 90 points, and hourly is capped at 500
buckets (~20.8 days), the two limits compose into "wide range at daily
resolution, or narrower range at hourly resolution, never both."

**Why raw SQL, here only.** Prisma's `groupBy` groups by an actual
column's exact value — there is no way to express "group by the
truncated-to-the-hour value of a timestamp column" through it. This is
the one place in the codebase (besides the trivial `SELECT 1` health
probe) using `$queryRaw`, and only for this reason; every other dashboard
query uses Prisma's normal query API. The query is fully static SQL text
with `interval`/`start`/`end` passed as genuine bind parameters via
`Prisma.sql` — never string-interpolated — and `interval` is additionally
constrained to the closed `'hour' | 'day'` union by `trendsQuerySchema`'s
`z.enum` before it ever reaches the repository, so even though
`date_trunc`'s first argument is a plain `text` parameter, it can never
carry arbitrary text. Table/column names are static SQL, never a
variable. `count(*)` is cast `::int` so Prisma deserializes plain JS
numbers, not `BigInt`.

### Severity distribution (`GET /api/dashboard/severity-distribution`)

`Alert.severity` counts within range — **never** `SecurityEvent.severity`.
Alerts represent detected security conditions; raw events don't, so a
"threat severity" chart is defined over alerts. Always all four
severities, fixed `LOW, MEDIUM, HIGH, CRITICAL` order (`Alert.severity`'s
own declared enum order) — never alphabetical (which would read
`CRITICAL, HIGH, LOW, MEDIUM`, a materially different and misleading
order for a severity chart) — with `0` for any severity with no matching
alerts in range. A genuine Prisma `groupBy` (severity is a real column),
no raw SQL needed.

### Timeline (`GET /api/dashboard/timeline`)

Merges recent `SecurityEvent`/`Alert`/`Incident` rows into one normalized,
newest-first feed — never a raw database row. Each entry:
`{timestamp, type, severity, source, summary, referenceId}`, where
`source` is `'SecurityEvent' | 'Alert' | 'Incident'` and `type` is the
`EventType` for a SecurityEvent, the `ruleId` for an Alert, or the fixed
label `'INCIDENT_CREATED'` for an Incident. Bounded (default limit 50,
max 100). Ordering is `createdAt DESC`, then `referenceId DESC` as a
deterministic tiebreak for equal timestamps.

**Implementation**: fetches up to `limit` rows from each of the three
tables independently (each a cheap, index-backed
`ORDER BY createdAt DESC, id DESC LIMIT limit`), merges, re-sorts, and
slices to `limit` — never more than `3×limit` rows touch memory. This
bound is provably sufficient, not just "good enough": no single table can
ever contribute more than `limit` rows to the correct global top-`limit`
result, regardless of how the other two are distributed, so fetching more
than `limit` from any one table first would never change the answer. No
raw SQL: the fan-in is small and each individual query is a plain,
efficient `findMany`.

### Top sources (`GET /api/dashboard/top-sources`)

The top `limit` (default 10, max 50) `sourceIp` values by total
`SecurityEvent` count within range, each enriched with `failedLoginCount`
and `alertCount`. Empty and the literal string `'unknown'` are excluded
(`securityEvent.controller.ts`'s ingestion path falls back to exactly that
string when neither a client-supplied `sourceIp` nor `req.ip` is
available — matching it is what makes the exclusion meaningful rather
than speculative). Ordered by event count descending, `sourceIp` ascending
as a deterministic tiebreak.

**Three bounded queries total, never one per source IP**: (1) `groupBy`
on `SecurityEvent.sourceIp` for the top-N ranking, (2) a single `groupBy`
scoped to exactly those N IPs (`sourceIp: {in: [...]}`) for
`failedLoginCount`, (3) the same shape against `Alert` for `alertCount`.
All three are genuine Prisma `groupBy` calls (`sourceIp` is a real
column) — no raw SQL. The enrichment queries never re-sort; the ranking
from query (1) is preserved through the merge.

### Performance & indexing

Three new indexes, each mapping to a concrete query introduced by this
phase (no speculative additions):

| Index | Serves |
|---|---|
| `Alert[severity, createdAt]` | `criticalAlerts` and severity-distribution — not served by the existing `[severity, status]` (no `createdAt`) |
| `Alert[createdAt]` | trends' per-bucket alert counts and the timeline's "recent alerts" — an unfiltered range scan, which none of Alert's other (all-composite, none leading with `createdAt` alone) indexes serve |
| `Incident[createdAt]` | trends' per-bucket incident counts and the timeline's "recent incidents" — same reasoning |

Every other dashboard query reuses an index that already existed before
this phase: `SecurityEvent[createdAt]`/`[type, createdAt]` (totalEvents,
failedLogins, event trends), `SecurityEvent[type, createdAt]` again for
`suspiciousIps`'s multi-value `type IN (...)` (Postgres range-scans each
matching type), `Alert[status, createdAt]` (`resolvedAlerts`,
`openAlerts`), `Incident[status, createdAt]` (`activeIncidents`'s
multi-value `status IN (...)`), and `Alert[sourceIp, createdAt]`
(top-sources' alert-count enrichment, as a covering index-only scan).

No N+1 anywhere: every service function issues a small, fixed number of
queries regardless of result size — `getSummary` runs 7 independent
counts via `Promise.all`, `getTrends` runs 3 bucketed queries,
`getTimeline` runs 3 bounded `findMany`s, `getTopSources` runs exactly 3
(one ranking query plus two enrichment queries scoped to the winning IPs,
never one query per IP). Nothing in this phase loads an unbounded row set
into Node to aggregate in application code.

### Timezone semantics

All aggregation is UTC. Every timestamp field (`createdAt`, trend
`bucket`, timeline `timestamp`, resolved `range.startDate/endDate`) is a
`Date` in every DTO, serialized by Express's default `Date.prototype.toJSON`
into an ISO 8601 string with a `Z` (UTC) suffix — the same convention
every other endpoint in this codebase already uses; no manual string
formatting.

**Trend bucketing is UTC-aligned independently of the database session's
timezone setting.** Postgres's `date_trunc('hour'|'day', timestamptz)`
implicitly converts its input to the *session's* `timezone` GUC before
truncating — which this application never sets and cannot guarantee is
UTC. The raw queries in `dashboard.repository.ts` instead use
`date_trunc($1, "createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`: the
first `AT TIME ZONE 'UTC'` converts the `timestamptz` to a naive UTC
wall-clock `timestamp` (timezone-independent calendar truncation), the
second converts the truncated naive value back to an unambiguous
`timestamptz`. This also avoids a `pg`/Prisma driver gotcha where a naive
`timestamp` (no timezone) result can otherwise be deserialized using the
*Node process's local* timezone rather than UTC. The zero-fill bucket
boundaries generated in `dashboard.service.ts` use pure epoch-millisecond
floor division (`Math.floor(ms / bucketMs) * bucketMs`), which is UTC-
aligned by construction (epoch time has no timezone/DST concept) and
produces bit-for-bit the same boundaries as the database side, so rows
and zero-filled buckets always match by exact timestamp.

### Explicitly not built in this phase

Redis caching of dashboard responses, `DashboardStats`/`DailyMetrics`
tables or materialized views (the current dataset size doesn't justify
denormalization — correctness before premature optimization), a sixth
"everything" endpoint, the React dashboard/Recharts/any frontend, and
live/WebSocket streaming. All explicitly deferred to later phases.

## Security controls (in place)

helmet · explicit CORS allow-list (no wildcard) · Redis-backed rate
limiting on auth endpoints · Zod validation on every input, `.strict()`
schemas reject unexpected fields (e.g. a client-supplied `role`) · Prisma
parameterized queries · Argon2id password hashing, never logged, never
returned in any API response · JWT algorithm explicitly pinned (no
`alg:none`, no algorithm confusion) · refresh tokens stored only as a
SHA-256 hash, never in a JSON response, never in browser storage ·
`httpOnly`/`sameSite=strict` refresh cookie, `secure` in production · hpp
· compression · centralized error handling that never leaks stack traces,
driver messages, or secrets in any environment · `.env`-based secrets,
never committed · structured request + audit + security-event logging
that never serializes headers, cookies, or request bodies · authorization
checks at route (middleware) and service layer · timing-safe login
rejection (dummy Argon2 verification on every early-reject path) ·
detection-engine failure isolation (a detector/provider failure is never
reclassified as a finding, never escalates severity) · deterministic,
DB-enforced alert deduplication (`Alert.dedupeKey` unique constraint, not
an application-level race) · mock threat-intelligence providers are fully
deterministic (never `Math.random()`), so detection behavior is
reproducible without depending on, or leaking data to, a real external
service · alert/incident state machines enforced server-side via a fixed
transition table plus a conditional database update, not "whatever the
enum permits" · target-user identity/role/active-status for
assignment always re-read from the database, never trusted from the
client · investigation notes are append-only with no edit/delete code
path, client-supplied authorId/createdAt/id rejected outright · audit-log
query API is strictly ADMIN-only (ANALYST/VIEWER get 403) with bounded,
allowlisted filters and no arbitrary metadata/JSON filtering, protecting
against both unauthorized access to the full activity history and
unbounded/expensive queries · dashboard aggregation queries enforce a
maximum date-range span and a maximum trend-bucket count (never an
unbounded full-table analytics scan); the one raw-SQL query family
(trend bucketing) uses only genuine bind parameters via `Prisma.sql`,
never string interpolation, with the bucketing interval additionally
constrained to a closed enum before it reaches the query.

## Phase 8 — API Contract Hardening

Not a new subsystem — a freeze-and-verify pass over everything Phases 3–7
built, before frontend work begins. See [docs/api.md](api.md) for the
human-readable API summary this phase produced.

**OpenAPI completeness.** Auth (`register`/`login`/`refresh`/`logout`/`me`)
and Users (`list`/`getById`) were added to the registry — the only gap
found. Response codes are hand-composed per route rather than a blanket
spread of the shared error set: `register`/`login`/`refresh`/`logout` have
no `requireAuth`/`requireRole` in their middleware chain at all, so
documenting a generic "missing bearer token" 401 or a role-based 403 on
them would describe a response those routes structurally cannot produce.
`refresh`/`logout` authenticate via the httpOnly refresh cookie, now
modeled as its own `cookieAuth` security scheme rather than folded into
`bearerAuth`. `/health*` and `/api/docs*` remain deliberately excluded —
infrastructure/liveness probes and the self-referential docs endpoint, not
versioned API resources — enforced by a new contract test
(`tests/integration/apiContract.test.ts`) that walks every mounted
router's own route table and asserts it matches the generated OpenAPI
document's path set in both directions (nothing undocumented, nothing
documented that no longer exists).

**Response-contract fix.** `GET /api/users` (Phase 3, predates every later
phase's list-endpoint convention) returned
`{success, data: {users, total, page, limit}}` — no `pagination` key, no
`totalPages`, pagination fields nested inside `data` alongside the array.
Every other list endpoint (events/alerts/incidents/audit-logs/dashboard)
returns `{success, data: [...], pagination: {page, limit, total,
totalPages}}`. Fixed in `user.service.ts`/`user.controller.ts` to match;
the one existing test asserting the old shape was updated, and a new test
asserts the standard envelope.

**Environment documentation fix.** `RATE_LIMIT_EVENTS_WINDOW_SECONDS`/
`RATE_LIMIT_EVENTS_INGEST_MAX_PER_IP` (Phase 4) were read by
`config/env.ts` but never listed in `.env.example` — fixed.

**Regression sweep, no code changes required.** Full read-through of
auth/RBAC/rate-limiting/error-handling/audit-logging/security-event
generation, all 8 Prisma migrations, and the security-grep checklist
(`process.env`, raw SQL, wildcard CORS, secret logging, `eval`/
`child_process`, outbound HTTP clients, arbitrary sort/filter) found
nothing to fix — see the Phase 8 completion report for the full
per-category verdict. Two test assertions were tightened from a bare
`toHaveBeenCalled()` to an argument-checked `toHaveBeenCalledWith(...)`
(`auth.routes.test.ts`'s logout test, `alert.service.test.ts`'s dedupe-
preservation test) — the only test-quality gaps found in an otherwise
consistently honest suite (existing tests already distinguish, in their
own wording, "verified via a faithful in-memory Redis command double"
from "verified against live Redis," and "simulated via a mocked P2002"
from "verified under real concurrent load").

**RBAC matrix** (ADMIN/ANALYST/VIEWER; ✅ = allow, — = deny; unauthenticated
always 401 regardless of role):

| Endpoint | ADMIN | ANALYST | VIEWER |
|---|---|---|---|
| `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout` | ✅ (public) | ✅ (public) | ✅ (public) |
| `GET /api/auth/me` | ✅ | ✅ | ✅ |
| `GET /api/users`, `GET /api/users/:id` | ✅ | — | — |
| `POST /api/events` | ✅ | ✅ | — |
| `GET /api/events`, `GET /api/events/:id` | ✅ | ✅ | ✅ |
| `GET /api/alerts`, `GET /api/alerts/:id` | ✅ | ✅ | ✅ |
| `PATCH /api/alerts/:id/status`, `PATCH /api/alerts/:id/assign`, `POST /api/alerts/:id/promote-to-incident` | ✅ | ✅ | — |
| `GET /api/incidents`, `GET /api/incidents/:id` | ✅ | ✅ | ✅ |
| `POST /api/incidents`, `PATCH /api/incidents/:id/assign`, `POST /api/incidents/:id/notes` | ✅ | ✅ | — |
| `PATCH /api/incidents/:id/status` (all transitions except reopening) | ✅ | ✅ | — |
| `PATCH /api/incidents/:id/status` (`CLOSED -> INVESTIGATING` specifically) | ✅ | — | — |
| `GET /api/audit-logs` | ✅ | — | — |
| `GET /api/dashboard/*` (all five) | ✅ | ✅ | ✅ |
| `GET /health`, `GET /health/live`, `GET /health/ready` | public | public | public |

Every row is enforced by `requireRole`/service-layer checks (never a
frontend-only restriction), and every non-trivial cell has a
corresponding integration test asserting the exact status code — not
assumed from the middleware chain alone.

## Phase 11 — Live Infrastructure Verification

Phases 1–10 built and unit/integration-tested the entire system against
mocked Postgres/Redis/BullMQ boundaries — deliberately, since Docker was
never available in that environment (see "Health & readiness
architecture" above for the one exception already traced that way).
Phase 11 is the first time this codebase ever ran against a real,
live `docker compose` PostgreSQL + Redis + BullMQ stack, with a real
browser driving the real frontend against the real backend. It found and
fixed four real defects, none of which any of the (768, then 775, then
779) passing backend tests or 60 passing frontend tests had ever caught
— every one of them was invisible specifically *because* it only manifests
when a real dependency (BullMQ's own validation, a real path-aware cookie
jar, a real Express body-parser) is involved, rather than the mock that
stood in for it:

1. **BullMQ colon rejection** — `sentinelx:detection` (queue name) and
   `detect:<eventId>` (job ID) both crashed against a real BullMQ/Redis;
   fixed to hyphens. See "Detection Reliability & Dispatch" above.
2. **Logout never revoked the session** — the refresh cookie's `path`
   didn't cover `/api/auth/logout`, so a real client never sent it there.
   Fixed by widening the cookie's path to `/api/auth`. See "CSRF
   analysis" above.
3. **Session restoration was silently broken on every hard page reload**
   — `client/src/lib/api/client.ts` and `lib/api/endpoints/auth.ts` called
   `axios.post(url, null, ...)` for the two auth endpoints that take no
   body (`refresh`, `logout`). `typeof null === 'object'` in JavaScript,
   so axios treats a `null` payload as JSON-serializable and sends the
   literal 4-byte body `"null"` with `Content-Type: application/json`;
   Express's `express.json()` in its default `strict` mode rejects any
   top-level JSON primitive (only objects/arrays are accepted), throwing a
   `SyntaxError` the app's error handler didn't recognize — falling
   through to a generic 500. `AuthContext`'s session-restoration effect
   calls exactly this `refresh()` on every mount, so every hard reload of
   an authenticated session silently bounced to `/login`, even though the
   underlying refresh cookie was perfectly valid. Fixed on both sides:
   the three call sites now pass `undefined` (axios sends no body at all
   for `undefined`), and `middleware/errorHandler.ts` now recognizes a
   body-parser-style `SyntaxError` (`.status === 400`, the `http-errors`
   convention) and returns `400 INVALID_REQUEST_BODY` instead of falling
   through to `500`.
4. **`DetectionDispatch` failure-recording threw on every failure** — see
   the Phase 11 note under "Detection Reliability & Dispatch" above.

All four are covered by new regression tests that exercise the real
failure mode (a real BullMQ `Queue`/`Worker` construction, a real
`supertest.agent` cookie jar, a real `express.json()` body-parser, a real
Prisma-shaped payload check) rather than re-asserting against the same
mock that missed them the first time. Live verification also covered,
end-to-end against the real stack: registration, login, refresh rotation,
refresh-reuse chain revocation, account lockout, auth and event-ingestion
rate limiting (real Redis counters with live TTLs), the full RBAC matrix
via direct API calls per role, event ingestion and the severity trust
model, the complete detection pipeline (SecurityEvent → DetectionDispatch
→ BullMQ → Worker → 3 detectors → Alert → AlertEvent), alert/incident
status transitions and the ADMIN-only incident-reopen restriction, audit
logging (including a scan of the full response for credential/token
leakage), all five dashboard endpoints cross-checked directly against
Postgres, and the real frontend against the real backend in a live
browser (including `localStorage`/`sessionStorage`/`IndexedDB`/
`document.cookie` inspection confirming no token ever leaves memory).

## Project structure

```
SentinelX/
  server/
    src/
      config/        env.ts (Zod schema) + index.ts (typed config)
      controllers/    health, auth, user, securityEvent, alert, incident (Phase 6),
                        auditLog (Phase 6 remediation), dashboard (Phase 7)
      middleware/      requestLogger, notFoundHandler, errorHandler, requireAuth,
                         requireRole, validate, rateLimiter
      routes/           health, auth, user, securityEvent, alert, incident (Phase 6),
                          auditLog (Phase 6 remediation), dashboard (Phase 7),
                          docs (Swagger UI)
      services/          health, auth, password, token, loginProtection, audit,
                          securityEvent, user, alert (Phase 5 + Phase 6 management),
                          incident (Phase 6), auditLog (Phase 6 remediation),
                          dashboard (Phase 7)
      detection/          types, registry, defaultRegistry, orchestrator,
                            severityClassifier, ruleIds, reputationLookup,
                            detectors/ (bruteForce, suspiciousLogin,
                            impossibleTravel, ipReputation, domainReputation,
                            anomaly) — Phase 5
      repositories/       prismaClient, user, refreshToken, securityEvent,
                           alert, reputationCache, detectionDispatch (Phase 5),
                           incident, incidentNote (Phase 6), auditLog (Phase 6
                           remediation), dashboard (Phase 7)
      validators/          auth.validators.ts, user.validators.ts,
                            securityEvent.validators.ts, alert.validators.ts,
                            incident.validators.ts, auditLog.validators.ts,
                            dashboard.validators.ts (Zod)
      openapi/              registry.ts (zod-to-openapi registry + generator)
      utils/               logger, redisClient, errors, asyncHandler,
                            normalizeEmail, refreshCookie, haversine (Phase 5)
      types/                auth.ts, express.d.ts (Request.user augmentation)
      jobs/                 connection, detectionQueue, detectionWorker,
                             detectionDispatcher (Phase 5)
      integrations/          ipUtils, ipReputation/domainReputation/geoLocation
                              providers + types (mock-first, Phase 5)
      app.ts server.ts
    prisma/  schema.prisma, migrations/
    tests/{unit,integration}
  client/
    src/
      pages/ components/ features/ lib/ hooks/ types/
  docs/            architecture.md, database-schema.md
  docker-compose.yml
  .github/workflows/ci.yml
```

## Implementation phases

1. **Scaffolding** *(done)* — repo layout, tooling, Docker skeleton (Postgres + Redis), CI skeleton.
2. **Backend foundation** *(done)* — full Prisma schema/migration, typed config, structured logging, centralized error handling, health checks, Prisma/Redis client abstractions.
3. **Auth & RBAC** *(done)* — register/login/refresh/logout, Argon2id, JWT access/refresh rotation with reuse detection, requireAuth/requireRole, Redis-backed lockout + rate limiting, audit + security-event logging, admin-only `/api/users`.
4. **Event ingestion + search** *(done)* — `POST/GET /api/events`, `GET /api/events/:id`, Zod-validated ingestion policy, bounded search/pagination, its own rate limiter, OpenAPI docs at `/api/docs`.
5. **Detection engine** *(done)* — detector registry/orchestrator, brute-force/suspicious-login/impossible-travel/reputation(IP+domain)/anomaly detectors, mock-first threat-intel adapters, severity classifier, `AlertService` with DB-enforced deduplication, BullMQ background jobs with idempotent enqueue; reliability-remediated with a durable detection-dispatch outbox and atomic alert-evidence association.
6. **Alerts, incidents** *(done)* — search/detail/status-transition/assignment/promotion for alerts, full incident lifecycle (create, search, detail, status, assignment, append-only notes) with explicit state machines, race-safe promotion, audit trail; remediated with the admin-only audit-log *query* API (`GET /api/audit-logs`) — writing has existed since Phase 3, this is the read side.
7. **Dashboard aggregation APIs** *(done)* — summary/trends/severity-distribution/timeline/top-sources, all real database-backed aggregation (no hardcoded numbers, no mock responses), a documented time-range contract with a maximum-range guard, and UTC-safe time bucketing.
8. **API contract hardening + test completion** *(done)* — full OpenAPI coverage (auth/users added; only `/health*` and `/api/docs*` intentionally excluded), a route-vs-OpenAPI contract test, a fixed `/api/users` pagination-envelope inconsistency, an endpoint inventory and RBAC matrix, a full security/response/error-contract regression sweep, an environment-variable documentation gap fixed, and `docs/api.md`. No new product functionality. See "Phase 8 — API Contract Hardening" below.
9. **Frontend foundation** *(done)* — React/TS/Vite/Tailwind app, in-memory-only access token + httpOnly-cookie-only refresh, transparent refresh-mutex on 401, protected/role-protected routing (frontend RBAC as UX only, backend remains authoritative), a typed API client per resource group, TanStack Query with deliberately non-uniform polling, and a full test suite covering auth/routing/error-handling — no fabricated data anywhere.
10. **Frontend SOC dashboard + feature pages** *(done)* — dashboard (KPIs, trends, severity distribution, timeline, top sources, all backed by the real five dashboard endpoints), events/alerts/incidents/audit-log/users pages, a premium design system (see [frontend-architecture.md](frontend-architecture.md)) with light/dark themes, a command palette, and full responsive support.
11. **Live infrastructure verification** *(done)* — the first real `docker compose` PostgreSQL + Redis + BullMQ run, live browser testing of the real frontend against the real backend, and four real defects found and fixed. See "Phase 11 — Live Infrastructure Verification" above.
12. **Documentation & production hardening** *(done)* — this pass: README rewritten to reflect the actual current system, [threat-model.md](threat-model.md), [security.md](security.md), [deployment.md](deployment.md), [testing.md](testing.md), [development.md](development.md), and [frontend-architecture.md](frontend-architecture.md) added; a repository-wide security/dependency/documentation-accuracy audit; a final end-to-end smoke test against the live stack.
