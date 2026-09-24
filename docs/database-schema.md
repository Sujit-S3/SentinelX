# SentinelX Database Schema

Source of truth: [`server/prisma/schema.prisma`](../server/prisma/schema.prisma).
Initial migration: `server/prisma/migrations/20260921000000_init_foundation_schema`
(generated offline via `prisma migrate diff --from-empty`; **applied to and
verified against a real PostgreSQL 16 instance in Phase 11** — see
"Migration status" below). Seven further migrations layer on top.

## Design principles

1. **SecurityEvent and AuditLog are historical/evidence records.** A
   `User` being deleted must never delete them. Every FK from these two
   tables to `User` is nullable and uses `onDelete: SetNull` — the row
   survives, only the actor reference is cleared.
2. **Required (non-nullable) authorship links use `onDelete: Restrict`,
   not `Cascade`.** `Incident.createdById` and `IncidentNote.authorId`
   cannot be null (an incident/note always has an author), so the only
   safe way to protect history without allowing a `NULL` is to block the
   `User` deletion outright while such rows exist. In practice this means
   the intended lifecycle operation for a user who has left is
   deactivation (`User.isActive = false`), not a hard delete — hard
   delete only succeeds for a user with no historical footprint.
3. **A join table cascades with the parent it structurally belongs to,
   and restricts the thing it cites as evidence.** E.g. deleting an
   `Alert` cleans up its own `AlertEvent` rows (cascade), but deleting a
   `SecurityEvent` that an `AlertEvent` cites is blocked (restrict) —
   you can't silently make an alert's evidence trail incomplete.
4. **Every index maps to a named query.** No index was added "just in
   case" — see the table below.
5. No DB-level immutability trigger was added for SecurityEvent/AuditLog
   (no `UPDATE`/`DELETE` rule). That would be real added operational
   complexity (trigger maintenance, migration complexity) the brief for
   this phase didn't ask for; immutability today is enforced by the
   relation design above plus "nothing in the codebase updates these
   rows" (there is no update path — only `create`).

## Models

### User

| Field | Type | Notes |
|---|---|---|
| id | uuid, PK | |
| email | varchar(255), unique | |
| passwordHash | text | Argon2id hash, added in Phase 3 — never a raw password |
| name | text | |
| role | `Role` enum | `ADMIN \| ANALYST \| VIEWER`, default `VIEWER` |
| isActive | boolean | default `true`; the intended way to "remove" a user (see principle 2) |
| failedLoginCount | int | default 0, used by Phase 3 lockout logic |
| lockedUntil | timestamptz? | |
| lastLoginAt / lastLoginIp | timestamptz? / text? | |
| createdAt / updatedAt | timestamptz | |

No extra indexes: email's `unique` constraint already provides the only
lookup pattern currently anticipated (login by email), and the table isn't
expected to be large enough to need a `role` index for admin listing
queries.

### RefreshToken

Raw refresh tokens are **never stored** — only `tokenHash`. Rotation forms
a chain via `replacedByTokenId` (self-relation, `onDelete: SetNull` so a
future cleanup job can purge old tokens without fighting the chain).

| Index | Query it serves |
|---|---|
| `[userId, expiresAt]` | "this user's active sessions" — checked on every login/refresh/logout |
| `[expiresAt]` | a future cleanup job's global sweep for expired tokens |

`userId` → `User`: `onDelete: Cascade` (a session is meaningless without
its user, and isn't itself evidence).

### SecurityEvent

| Field | Type | Notes |
|---|---|---|
| severity | `AlertSeverity` enum | **Authoritative.** Added in Phase 4, `@default(LOW)`. Reuses the existing `Alert`-originated enum rather than a new one. Set only by trusted internal callers (`recordSecurityEvent`) — never by `POST /api/events`. See docs/architecture.md's "Security Event Severity Trust Model". |
| sourceReportedSeverity | `AlertSeverity?` enum, nullable | **Not authoritative.** Added in a Phase 4 remediation. Always null for internally generated events; optionally set by a manual API caller via `POST /api/events` and preserved as-is for audit — never copied into `severity`. No default (nullable is itself the "not reported" state), no index (not filtered/searched). |

| Index | Query it serves |
|---|---|
| `[type, createdAt]` | detection scans: "all `LOGIN_FAILURE` events in the last N minutes" |
| `[severity, createdAt]` | (Phase 4) events search filtering by severity, newest first |
| `[sourceIp, createdAt]` | brute-force/IP scans: "all events from this IP recently" |
| `[userId, createdAt]` | suspicious-login checks and the events search API: "this user's recent history" |
| `[createdAt]` | (Phase 4) the events search API's default/no-filter view: "browse recent events" — none of the composite indexes above lead with `createdAt`, so they don't serve an unfiltered scan |

`userId` → `User`: nullable, `onDelete: SetNull` (principle 1). `sourceIp`
is stored as `text`, not Postgres `inet` — keeps it fully queryable through
Prisma Client without an `Unsupported()` escape hatch; validity is
enforced at the API boundary (Zod), as of Phase 4.

### DetectionDispatch

Added in the Phase 5 reliability remediation — the durable outbox record
that decouples "a `SecurityEvent` needs detection" from "Redis/BullMQ is
reachable right now." See docs/architecture.md's "Detection Reliability &
Dispatch" for the full design.

| Field | Type | Notes |
|---|---|---|
| eventId | uuid, unique, FK → SecurityEvent | One dispatch record per event. `onDelete: Cascade` — deliberately different from `SecurityEvent`'s *other* relations (which all `SetNull`/`Restrict` to protect evidence, per principle 1/3): this row is purely operational, has no independent meaning without its event, and isn't itself evidence of anything. |
| status | `DetectionDispatchStatus` enum | `PENDING \| PROCESSING \| COMPLETED \| FAILED`, default `PENDING`. |
| attempts | int | Default 0. The sole retry counter for detection dispatch — shared by every failure path (enqueue failure, worker job failure, stale-`PROCESSING` reclaim). |
| availableAt | timestamptz | Default `now()`. When the row next becomes eligible for a dispatch attempt; pushed forward by exponential backoff on each failure. |
| processedAt | timestamptz? | Set only on success. |
| lastError | text? | Truncated to 500 characters at the application layer (`detectionDispatch.repository.ts`) before writing — no DB-level length constraint, to avoid an insert failing outright on an oversized message; the bound is enforced before it ever reaches Postgres. |

| Index | Query it serves |
|---|---|
| `[status, availableAt]` | The dispatcher's two core queries: "PENDING rows due now, oldest first" and "PROCESSING rows stuck past the staleness threshold" (both filter on `status` first, then compare a timestamp). |

No separate index for `eventId` — its `@unique` constraint already serves
as the lookup index (same reasoning as `ReputationCache.subject`/
`subjectType` below).

### Alert / AlertEvent

| Field | Type | Notes |
|---|---|---|
| ruleId | text | Added in Phase 5. Which detector produced this alert (e.g. `"BRUTE_FORCE_LOGIN"`). Free-text, not an enum — detectors are a growing, code-defined set (`detection/registry.ts`), not a fixed small vocabulary, so a new detector shouldn't require a migration. |
| dedupeKey | text, unique | Added in Phase 5. Deterministic idempotency/dedup key (`${ruleId}:${dimension}:${timeBucket}` — see `services/alert.service.ts`). The unique constraint **is** the dedup mechanism: a `P2002` on insert is the "already alerted" decision, atomic even under concurrent workers — not an application-level check-then-act. `NOT NULL` with no default (see the migration file's header: every Alert row is created exclusively by `AlertService`, which always supplies one; there is no valid legacy state lacking it). |
| metadata | jsonb | Added in Phase 5. Structured, detector-specific evidence (counts, thresholds, scores) — the finding's "why," machine-readable. Same pattern as `SecurityEvent.metadata`/`AuditLog.metadata`. |

| Index | Query it serves |
|---|---|
| `Alert[severity, status]` | Alert-search API's combined severity+status filter. (This index's original doc comment anticipated it also serving dashboard severity-distribution/criticalAlerts — Phase 7 found that's not actually true, since it doesn't include `createdAt`; see the dedicated `[severity, createdAt]` index added below.) |
| `Alert[status, createdAt]` | alert list default view: open alerts, newest first; also `resolvedAlerts`/`openAlerts` (Phase 7 dashboard summary) |
| `Alert[assignedToId, createdAt]` | "my assigned alerts," newest first. Upgraded from a bare `[assignedToId]` in Phase 6 now that the alert-search API actually filters by assignee while sorting by createdAt in the same query. |
| `Alert[ruleId, createdAt]` | Added in Phase 5. Per-rule alert volume (e.g. "how many brute-force alerts recently") — dashboard/reporting use. |
| `Alert[sourceIp, createdAt]` | Added in Phase 6. Alert-search API filter — mirrors `SecurityEvent`'s identical index; also serves as a covering index-only scan for the Phase 7 dashboard's top-sources alert-count enrichment. |
| `Alert[severity, createdAt]` | Added in Phase 7. Dashboard `criticalAlerts` (`severity = CRITICAL AND createdAt` range) and severity-distribution (grouped by severity, bound by a createdAt range) — neither is served by `[severity, status]` above, which has no `createdAt`. |
| `Alert[createdAt]` | Added in Phase 7. Dashboard trends' per-bucket alert counts and the timeline's "recent alerts" — both an unfiltered createdAt range scan, which none of Alert's other (all-composite, none leading with bare `createdAt`) indexes serve. Mirrors `SecurityEvent`'s identical bare `[createdAt]` index (Phase 4, same reasoning). |

`AlertEvent` is a pure join table with a composite primary key
`@@id([alertId, eventId])` (no surrogate id). `alertId → Alert` cascades;
`eventId → SecurityEvent` restricts (principle 3). That composite PK is
also what makes evidence association idempotent under the Phase 5
reliability remediation's dedupe-hit path (`AlertService.attachEvents`,
via `createMany({..., skipDuplicates: true})`): attaching the same event
to the same alert twice is a guaranteed-safe no-op for the duplicate,
enforced by this existing constraint — no new schema was needed for it.

### Incident / IncidentAlert / IncidentNote

| Index | Query it serves |
|---|---|
| `Incident[status, createdAt]` | incident queue default view; also `activeIncidents`'s multi-value `status IN (...)` filter (Phase 7 dashboard summary — a snapshot, so only this index's leading `status` column is used, not `createdAt`) |
| `Incident[assignedToId, createdAt]` | "my assigned incidents," newest first. Upgraded from a bare `[assignedToId]` in Phase 6, same reasoning as `Alert`'s. |
| `Incident[createdById, createdAt]` | Added in Phase 6. Incident-search API filter ("incidents created by this analyst") — mirrors `AuditLog`'s identical `[actorId, createdAt]` shape. |
| `Incident[createdAt]` | Added in Phase 7. Dashboard trends' per-bucket incident counts and the timeline's "recent incidents" — same reasoning as `Alert`'s identical addition above. |
| `IncidentAlert[incidentId]` | Added in Phase 6. "All alerts for this incident" (`getIncidentById`'s nested include) — previously served incidentally by the old composite primary key's leading column; needs an explicit index now that `alertId` alone is the key (see below). |
| `IncidentNote[incidentId, createdAt]` | one incident's investigation timeline, chronological |

**`IncidentAlert`'s primary key changed in Phase 6**: from the composite
`@@id([incidentId, alertId])` to `alertId` alone (`@id`). This is a
structural, not just conventional, expression of "an alert belongs to at
most one incident" — introduced because Phase 6's promotion endpoint
(`POST /api/alerts/:id/promote-to-incident`) needs "return *the* existing
incident for this alert" to be a well-defined question, and needs the
database's own uniqueness guarantee (not just an application-level check)
to stay correct under two concurrent promotion requests for the same
alert — see docs/architecture.md's "Alert Management & Incident Response"
for the full concurrency argument. `incidentId` still cascades on its
Incident relation; `alertId` still restricts on its Alert relation
(principle 3 — can't delete an Alert that's been promoted into an
Incident). No live data exists anywhere for this project to migrate, so
restructuring the key outright (rather than layering a redundant extra
unique constraint on top of the old composite key) was the smaller,
cleaner change.

`Incident.createdById` and `IncidentNote.authorId` both restrict on their
`User` relation (principle 2); `Incident.assignedToId` is nullable and
sets null instead (an assignment, unlike authorship, can be safely
cleared).

### AuditLog

| Index | Query it serves |
|---|---|
| `[actorId, createdAt]` | "this user's activity history" |
| `[resourceType, resourceId]` | "history of this specific resource" (e.g. one alert's trail) |
| `[createdAt]` | the audit-log browser's default reverse-chronological + date-range filter |
| `[action, createdAt]` | Added in the Phase 6 audit-log-query remediation. `GET /api/audit-logs?action=...` ("every `alert.status.changed` event," newest first). Unlike `resourceType`+`resourceId` (scoped to one resource's inherently small trail) or `actorId` (already indexed), a bare `action` filter isn't scoped to a single resource and can realistically match a large fraction of the table. |

`actorId` → `User`: nullable, `onDelete: SetNull` (principle 1 — the log
row is the whole point of this table and must outlive the actor).

`GET /api/audit-logs` (ADMIN-only; see `docs/architecture.md`'s "Audit Log
Query API") is the query side of this model — no new table, no duplicated
write path, just this one new index plus the filters/pagination the
endpoint needed.

### ReputationCache

Caches external IP/domain reputation lookups so detection jobs and the
`/threat-intelligence` API don't re-hit external providers on every check.

- `@@unique([subject, subjectType])` — one current cached record per
  subject; this constraint **is** the lookup index for "get the cached
  reputation of X," so no separate index was added for it.
- `@@index([expiresAt])` — a cache-eviction sweep: "everything that has
  expired."

`subjectType` uses a small `ReputationSubjectType` enum (`IP | DOMAIN`)
added during this phase — it wasn't in the original required-enum list,
but the field needed a constrained type rather than a free-text string;
low-risk, additive, and matches what `docs/architecture.md` already
described for this cache.

## Types

- All primary keys and foreign keys are Postgres `uuid` (`@db.Uuid`),
  generated client-side by Prisma (`@default(uuid())`) — no dependency on
  a Postgres extension like `pgcrypto`.
- All timestamps are `timestamptz(3)` (with time zone), not bare
  `timestamp` — avoids server-local-time ambiguity.
- `metadata`/`raw` JSON columns map to Postgres `jsonb` (Prisma's default
  for the `Json` type on the `postgresql` provider).

## Migration status

**All eight migrations have since been applied to, and verified against, a
real PostgreSQL 16 instance** (`docker compose up -d`, then
`npx prisma migrate deploy` — Phase 11's live-infrastructure verification).
`prisma migrate status` reports "Database schema is up to date"; every
table, enum, foreign key, and index below was independently confirmed via
direct `psql` inspection, not just trusted from the schema file. The
generation history below is kept for provenance — it's still exactly how
each migration's SQL came to be, offline generation just no longer means
"unverified."

All eight migrations were originally generated **offline** (no live
database available at the time each was authored, Phases 2–7):

- `20260921000000_init_foundation_schema` — via
  `prisma migrate diff --from-empty --to-schema-datamodel=schema.prisma --script`,
  which computes the DDL purely from the schema file and needs no
  database connection.
- `20260921100000_add_security_event_severity_and_indexes` (Phase 4) — by
  regenerating that same full-schema DDL after adding `SecurityEvent
  .severity` and its two new indexes, then diffing it against the first
  migration's SQL to isolate exactly this delta (one column, two indexes).
- `20260922000000_add_source_reported_severity` (Phase 4 severity-trust
  remediation) — the `--from-empty` diff necessarily regenerates the
  *entire* schema from scratch (there's no reachable shadow database to
  diff incrementally against), so this one's single `ADD COLUMN` statement
  was taken verbatim from that fresh output's `SecurityEvent` table
  definition rather than from a line-by-line diff against migration two.
- `20260922120000_add_alert_detection_fields` (Phase 5) — same
  from-scratch-regeneration approach: `ruleId`/`dedupeKey`/`metadata` and
  the new `Alert_dedupeKey_key`/`Alert_ruleId_createdAt_idx` were taken
  verbatim from the fresh output's `Alert` table definition.
- `20260922180000_add_detection_dispatch` (Phase 5 reliability
  remediation) — same approach again: the new `DetectionDispatchStatus`
  enum, the `DetectionDispatch` table, its two indexes, and its foreign
  key to `SecurityEvent` were taken verbatim from the fresh output. No
  changes were needed for the evidence-association fix (Issue 2 of the
  same remediation) — the constraint it relies on (`AlertEvent`'s
  composite primary key) already existed from the original Phase 2
  schema.
- `20260923000000_add_alert_incident_management` (Phase 6) — **not** a
  verbatim slice of a fresh `--from-empty` regeneration, unlike every
  migration above: that approach only produces `CREATE TABLE`/
  `CREATE INDEX` statements for a brand-new database, but this migration
  needed to *alter* constraints/indexes the init migration already
  created (drop and re-add `IncidentAlert`'s primary key; drop and
  replace two single-column indexes with composite ones). The statements
  were hand-written to express exactly that delta, then cross-checked
  against a fresh `--from-empty` diff's output for the exact target index
  names/column lists.
- `20260923120000_add_audit_log_action_index` (Phase 6 audit-log-query
  remediation) — back to the verbatim-slice approach: this one only adds
  a single new index (`AuditLog_action_createdAt_idx`), no altered
  constraints, so unlike the migration directly above it, the `CREATE
  INDEX` statement was taken directly from a fresh `--from-empty` diff's
  output.
- `20260924000000_add_dashboard_indexes` (Phase 7) — verbatim-slice again:
  three new indexes (`Alert_severity_createdAt_idx`, `Alert_createdAt_idx`,
  `Incident_createdAt_idx`), no altered constraints, taken directly from a
  fresh `--from-empty` diff's output.

Each has a `migration_lock.toml` alongside it, matching what
`prisma migrate dev` would have produced against a live database at each
step.

**Confirmed live** (Phase 11): 12 tables (11 model tables +
`_prisma_migrations`), 7 enums with every documented member present, 27
primary/foreign-key constraints, and 44 indexes — all matching this
document exactly. To reproduce locally: `docker compose up -d`, then
`npx prisma migrate deploy` (applies all eight in order and records them
in `_prisma_migrations`), then confirm with `GET /health/ready`. See
[deployment.md](deployment.md) for the full local-setup walkthrough.
