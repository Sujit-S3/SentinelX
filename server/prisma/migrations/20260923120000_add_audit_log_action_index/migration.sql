-- Generated offline (no reachable PostgreSQL instance — Docker Desktop not
-- installed; same documented constraint as every prior migration). This
-- one is purely additive — a single new index, no altered constraints —
-- so unlike the Phase 6 alert/incident migration, the statement below
-- could be (and was) taken verbatim from a fresh `--from-empty` diff's
-- output. Not applied or verified against a real database. Run
-- `npx prisma migrate deploy` once Postgres is reachable, then re-verify
-- before relying on it.
--
-- Phase 6 audit-log-query remediation: GET /api/audit-logs supports
-- filtering by `action` (e.g. "every alert.status.changed event"), which
-- had no index coverage at all — unlike `resourceType`+`resourceId`
-- (scoped to one resource's inherently small audit trail) or `actorId`
-- (already indexed), a bare `action` filter is not scoped to one resource
-- and can realistically match a large fraction of the table. See
-- docs/architecture.md's "Audit Log Query API".

-- CreateIndex
CREATE INDEX "AuditLog_action_createdAt_idx" ON "AuditLog"("action", "createdAt");
