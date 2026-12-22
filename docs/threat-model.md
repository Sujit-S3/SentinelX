# SentinelX Threat Model

Scope: the actual, current implementation (backend Phases 1–8, frontend
Phases 9–10, live-verified Phase 11 — see
[architecture.md](architecture.md)). Each threat below is documented as
**Threat → Attack surface → Mitigation → Residual risk**. A mitigation is
only listed if it is actually implemented and, where practical, actually
tested — not aspirational. See [security.md](security.md) for how each
control is implemented in code, and the "Phase 11 — Live Infrastructure
Verification" section of [architecture.md](architecture.md) for what was
independently confirmed against a real running stack rather than assumed
from the source alone.

---

### Credential stuffing / password guessing

- **Attack surface**: `POST /api/auth/login`.
- **Mitigation**: Redis-backed rate limiting, both per-IP
  (`RATE_LIMIT_LOGIN_MAX_PER_IP`) and per-email
  (`RATE_LIMIT_LOGIN_MAX_PER_EMAIL`) — stacked deliberately so rotating
  IPs against one target email, or trying many emails from one IP, still
  hits the other limiter. Argon2id (memory-hard) makes offline verification
  of a leaked hash expensive even if the database were ever exfiltrated.
  Live-verified in Phase 11: exact threshold enforcement, correct
  `429`/`Retry-After`/`RateLimit-*` headers, a real Redis key with a live
  TTL.
- **Residual risk**: rate limiting is per-instance-shared (Redis), not
  distributed-attack-aware beyond that — a large botnet spreading low-rate
  attempts across many IPs against many different emails is not
  distinguishable from organic traffic by this layer alone. No CAPTCHA or
  device-fingerprinting layer exists.

### Brute force against a single account

- **Attack surface**: `POST /api/auth/login`, repeated against one email.
- **Mitigation**: account lockout (`AUTH_LOCKOUT_THRESHOLD`, default 5
  failures) sets `User.lockedUntil`, independent of the rate limiter above
  (Phase 11 live testing confirmed both fire, with the rate limiter
  reached first at the same attempt count when both thresholds happen to
  match). A `MULTIPLE_FAILED_LOGINS` `SecurityEvent` (HIGH severity) is
  recorded and flows through the real detection pipeline into an alert
  (`BRUTE_FORCE_LOGIN` rule) — live-verified end to end in Phase 11,
  including the resulting `Alert`/`AlertEvent` rows.
- **Residual risk**: lockout duration is fixed
  (`AUTH_LOCKOUT_DURATION_SECONDS`), not adaptive/escalating for repeat
  offenders across multiple lockout cycles.

### Refresh-token theft / replay

- **Attack surface**: the `refreshToken` httpOnly cookie, if exfiltrated
  by some means outside this application's own control (e.g. a
  compromised machine, a malicious browser extension, a proxy).
- **Mitigation**: the cookie is `httpOnly` (never readable by JavaScript
  — confirmed live in Phase 11 via `document.cookie` inspection returning
  an empty string on an authenticated page) and `sameSite=strict`.
  Refresh tokens are single-use and rotated on every call; the server
  stores only a SHA-256 hash, never the raw token. **Reuse detection**:
  presenting an already-rotated-away token doesn't just fail — it revokes
  the *entire* token chain descending from it, treating reuse as evidence
  of compromise. Live-verified in Phase 11: replaying an old token failed
  with 401, and the *current*, otherwise-still-valid token in the same
  chain was also revoked as a result, confirmed directly against the
  `RefreshToken` table.
- **Residual risk**: revocation is reactive (triggered by the legitimate
  user's next refresh attempt after a thief has already used the stolen
  token once) — there's no push-based "kill this session now" admin
  action, and no device/IP-binding on the refresh token itself.

### Session fixation

- **Attack surface**: login flow.
- **Mitigation**: every successful login issues a brand-new access/refresh
  pair with fresh JWT `jti` values and a fresh `RefreshToken` row — there
  is no concept of a pre-existing session ID a client could supply or an
  attacker could pre-set, since the token itself *is* the session and is
  always server-generated at login time.
- **Residual risk**: none identified specific to this design.

### Privilege escalation

- **Attack surface**: any request body containing a `role` field; any
  admin-only endpoint.
- **Mitigation**: every input-validation schema uses Zod's `.strict()`
  mode, rejecting unknown keys outright (a client-supplied `role` in a
  register/update body is a 400, not silently ignored). No code path
  reads a role or identity claim from a request body anywhere in the
  app — role always comes from the verified access-token payload, set
  once at login/registration (new accounts are always `VIEWER`, with no
  self-service elevation endpoint). `requireRole` middleware enforces
  authorization at the route layer for every privileged action.
  Live-verified in Phase 11: the full ADMIN/ANALYST/VIEWER/anonymous
  matrix tested directly against the API (not just the UI), confirming
  every result matches the documented matrix.
- **Residual risk**: none identified — role elevation has no code path at
  all today (an ADMIN must promote a user directly in the database; there
  is deliberately no API for it, since none was asked for).

### IDOR (insecure direct object reference)

- **Attack surface**: any `:id`-parameterized route (events, alerts,
  incidents, users).
- **Mitigation**: authorization is role-based, not ownership-based, for
  every resource in this system — a VIEWER can read *any* event/alert/
  incident by ID (that's the intended SOC model: analysts see the whole
  picture, not just "their own" cases), and write operations are gated by
  `requireRole`, not by a "did you create this" check that a manipulated
  ID could bypass. There is no per-row ownership field an ID swap could
  exploit around. `GET /api/users/:id` and `GET /api/audit-logs` are
  `ADMIN`-only regardless of which ID is requested.
- **Residual risk**: this model is a deliberate design choice (a SOC tool
  where broad read access within a role is the point), not a gap — flagged
  here for completeness, not as an open issue.

### Malicious event-severity spoofing

- **Attack surface**: `POST /api/events`.
- **Mitigation**: `severity` is never accepted from the client at all —
  rejected outright by the `.strict()` schema, not silently
  accepted-and-ignored. A caller may optionally submit
  `sourceReportedSeverity`, explicitly modeled and documented as a
  **non-authoritative** claim; the real `severity` for a manually-created
  event is always `LOW`, only ever escalated by the real detection
  pipeline. Live-verified in Phase 11: a client-claimed `CRITICAL`
  `sourceReportedSeverity` was confirmed, directly in Postgres, to never
  override the authoritative `LOW`.
- **Residual risk**: none identified — this is the one field this system
  treats as adversarial-by-default, on purpose.

### API abuse (excessive automated use of legitimate endpoints)

- **Attack surface**: any authenticated endpoint, most concretely event
  ingestion.
- **Mitigation**: `POST /api/events` has its own Redis-backed rate limiter
  (`RATE_LIMIT_EVENTS_INGEST_MAX_PER_IP`, independent from the auth
  limiters). An `API_ABUSE` `EventType` and a dedicated anomaly detector
  (rolling per-user/IP baseline, z-score threshold) exist to flag unusual
  *volume* patterns after the fact. Live-verified in Phase 11: exactly 30
  requests succeeded, the 31st/32nd correctly received 429 with the right
  `Retry-After`.
- **Residual risk**: rate limits are fixed thresholds, not adaptive to
  historical baseline per caller.

### Rate-limit bypass attempts

- **Attack surface**: the rate-limiting layer itself (e.g. spoofed
  `X-Forwarded-For`, header manipulation).
- **Mitigation**: Express's `trust proxy` configuration and `req.ip`
  resolution follow the standard Express-recommended pattern; rate-limit
  keys are IP- and (for login) email-based, computed server-side from
  `req.ip`, never from a client-suppliable header taken at face value.
- **Residual risk**: this has not been load/penetration-tested against a
  real reverse-proxy deployment topology — see
  [deployment.md](deployment.md)'s production considerations for what a
  real deployment needs to get right (a correctly configured
  `trust proxy` hop count matching the actual proxy chain).

### SQL injection

- **Attack surface**: every database-touching endpoint.
- **Mitigation**: all database access goes through Prisma's parameterized
  query builder. The one exception — `dashboard.repository.ts`'s
  time-bucket `date_trunc` queries, which need raw SQL because Prisma's
  query API can't express bucketed time truncation — uses Prisma's tagged
  **template** form (`prisma.$queryRaw\`...\``), which parameterizes
  interpolated values automatically; it is not string concatenation.
  Verified in the Phase 8 regression sweep (grepped for raw string-built
  SQL — none found outside that one parameterized call site) and
  re-confirmed unchanged through Phase 11.
- **Residual risk**: none identified.

### XSS (cross-site scripting)

- **Attack surface**: any user-controlled string rendered in the UI
  (alert/incident titles and descriptions, event metadata, user names).
- **Mitigation**: React auto-escapes all rendered text by default; the
  frontend contains zero uses of `dangerouslySetInnerHTML` (grepped, none
  found). The backend sends `Content-Security-Policy` and other Helmet
  security headers on every response (confirmed live in Phase 11:
  `default-src 'self'`, `script-src 'self'`, `object-src 'none'`, and
  more).
- **Residual risk**: none identified in the current UI surface.

### CSRF (cross-site request forgery)

- **Attack surface**: `/api/auth/refresh`, `/api/auth/logout` — the only
  endpoints authenticated via a cookie rather than an explicit
  `Authorization` header a cross-site page cannot forge.
- **Mitigation**: `sameSite=strict` on the refresh cookie is the primary
  defense (the browser will not attach it to any cross-site request at
  all, including top-level navigations); CORS is a single explicit origin
  from env, never a wildcard. See [architecture.md](architecture.md)'s
  "CSRF analysis" for the full reasoning, including the documented
  deployment constraint if frontend/backend ever move to different
  registrable domains.
- **Residual risk**: explicitly documented in architecture.md — a future
  cross-domain deployment topology would need `sameSite=none` + `secure` +
  a real CSRF token, not today's design unchanged.

### Malicious/oversized metadata

- **Attack surface**: `POST /api/events`'s `metadata` field, incident
  notes.
- **Mitigation**: `metadata` is validated and bounded by the ingestion
  schema (not an arbitrary unbounded blob); `DetectionDispatch.lastError`
  is truncated to 500 characters at the application layer before being
  written, specifically to prevent an unbounded stack trace or malicious
  payload from filling a `TEXT` column without limit. Incident notes have
  an explicit `maxLength`.
- **Residual risk**: `metadata` is stored as JSON with validated shape but
  not a fully closed schema per event type — a determined caller can still
  put a large-but-bounded amount of arbitrary JSON in there.

### Sensitive audit-log leakage

- **Attack surface**: `GET /api/audit-logs`, and the log files themselves.
- **Mitigation**: the endpoint is strictly `ADMIN`-only (403 for
  ANALYST/VIEWER, live-verified). Every audit-log actor is a minimal safe
  DTO (`{id, email, name, role}` — never a password hash or other `User`
  field). No response body or log line anywhere in the codebase includes
  a password, JWT, refresh token, cookie value, or `Authorization` header
  — verified in Phase 11 by scanning the full raw JSON response of a real
  `/api/audit-logs` call, and separately grepping backend startup logs
  across the entire live session.
- **Residual risk**: audit-log `metadata` fields are written by
  first-party code paths only today (no user-controlled free text ends up
  there), so this residual risk is low but not formally schema-enforced.

### Queue/job manipulation

- **Attack surface**: BullMQ/Redis, if an attacker gained direct Redis
  access (a much larger compromise than any single API endpoint).
- **Mitigation**: job payloads are minimal (`{eventId}`), never
  executable code or a client-suppliable command; job IDs are
  deterministic (`detect-<eventId>`, not client-influenced) so a
  duplicate/forged enqueue for a known event ID just collapses into the
  same job rather than creating a new attack surface. Redis itself is not
  exposed publicly in the current Docker Compose setup (bound to
  `localhost` in local dev; see [deployment.md](deployment.md) for
  production network-isolation expectations).
- **Residual risk**: this mitigation assumes Redis is never directly
  reachable by anything untrusted — a network-isolation requirement
  documented in deployment.md, not something the application layer can
  itself enforce.

### Redis failure / unavailability

- **Attack surface**: not an attack per se, but an availability threat —
  detection coverage depends on Redis/BullMQ.
- **Mitigation**: the transactional-outbox pattern (`DetectionDispatch`)
  guarantees every `SecurityEvent` is eventually processed once Redis
  recovers, independent of its availability at write time — see
  "Detection Reliability & Dispatch" in architecture.md. `GET
  /health/ready` correctly reports `503` when Redis is unreachable
  (live-verified in Phase 11 with both a forced-down and forced-up test).
  Auth-related Redis operations (rate limiting, lockout counters) fail
  toward *rejecting* the request cautiously rather than silently
  bypassing the control.
- **Residual risk**: a sustained Redis outage delays (not loses) alerting
  — an analyst would see a growing backlog of `PENDING` `DetectionDispatch`
  rows rather than real-time alerts during the outage.

### PostgreSQL failure / unavailability

- **Attack surface**: availability — nearly every request touches
  Postgres.
- **Mitigation**: `server.ts` fails fast at startup if Postgres is
  unreachable (`logger.fatal` + `process.exit(1)`, before any request
  handling begins) rather than starting in a half-working state. `GET
  /health/ready` reports `503` for a mid-flight outage so an orchestrator
  can stop routing traffic.
- **Residual risk**: no read-replica/failover story exists at the
  application layer today — a single-instance Postgres is a single point
  of failure, which [deployment.md](deployment.md)'s managed-Postgres
  section addresses as a production preparation item, not something
  already deployed.

### Detection-job duplication

- **Attack surface**: the same `SecurityEvent` being dispatched more than
  once (e.g. the fast path *and* the recovery sweep both picking it up).
- **Mitigation**: this is handled by design, not avoided — see
  "Idempotent claiming" in architecture.md. A conditional `UPDATE ...
  WHERE status = 'PENDING'` ensures only one caller ever wins the claim;
  the loser is a safe no-op. Downstream, `Alert.dedupeKey` (a DB unique
  constraint, not an application-level check) and `AlertEvent`'s
  `skipDuplicates` make even a genuinely-duplicated detection run produce
  no duplicate alert or evidence row.
- **Residual risk**: none identified — this was specifically the subject
  of a Phase 5 reliability remediation and Phase 11 live verification of
  the resulting design.

### Stale `DetectionDispatch` processing

- **Attack surface**: a dispatch record stuck in `PROCESSING` because the
  worker that claimed it crashed or lost its Redis job.
- **Mitigation**: the recovery sweep reclaims any `PROCESSING` row idle
  longer than `DETECTION_DISPATCH_STALE_PROCESSING_MS`, going through the
  *same* bounded-retry accounting as any other failure (never an
  uncounted, potentially-infinite reclaim loop).
- **Residual risk**: none identified beyond the documented bounded-retry
  ceiling (`DETECTION_DISPATCH_MAX_ATTEMPTS`), after which the row is
  marked `FAILED` and stays visible rather than retried forever.

### Malicious source-IP/domain reputation data

- **Attack surface**: the threat-intelligence provider interfaces
  (`IIpReputationProvider`, `IDomainReputationProvider`).
- **Mitigation**: the current, default implementations are deterministic,
  local, mock providers (no outbound network call, no untrusted external
  data ingested today) — see architecture.md's "Threat intelligence
  adapters". A provider failure is never reclassified as a finding (an
  adapter error means "no reputation signal," not "definitely malicious"
  or "definitely clean").
- **Residual risk**: this becomes a real, not-yet-applicable threat the
  moment a real external provider (AbuseIPDB, VirusTotal, etc.) is
  plugged in — that integration would need its own input-sanitization and
  failure-handling review at that time, which is out of scope today since
  no real provider is wired up.

---

## Residual risks (current build)

- **Seed demo credentials**: the `@sentinelx.local` demo accounts must be
  changed/removed before real use; defaults are visible in the seed source
  (production seeding is guarded but not impossible).
- **No MFA, email verification, or password reset.**
- **Mock intelligence by default**: IP/domain reputation are deterministic
  mocks unless AbuseIPDB/VirusTotal keys are set; geolocation is mock-only,
  so impossible-travel findings are demonstrative until a real geo
  provider exists.
- **Single-instance assumptions**: API, detection worker, and dispatcher
  share one process; no HA/leader-election/queue observability.
- **No TLS termination in compose** and **`trust proxy` not enabled**
  (per-IP limits/audit IPs see the proxy until configured for the exact
  hop count).
- **Audit log append-only by application convention**, not DB-enforced/WORM;
  audit writes are best-effort.

## Out of scope for this threat model

- Physical/host-level security of wherever this is deployed.
- Supply-chain compromise of a dependency (partially addressed by
  [security.md](security.md)'s dependency-audit process, not a full SBOM/
  provenance story).
- Social engineering against a legitimate ADMIN user.
- Denial-of-service at the network/infrastructure layer (rate limiting
  addresses application-layer abuse, not a volumetric attack).
