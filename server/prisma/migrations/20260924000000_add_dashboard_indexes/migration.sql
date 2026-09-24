-- Generated offline (no reachable PostgreSQL instance — Docker Desktop not
-- installed; same documented constraint as every prior migration). This
-- one is purely additive — three new indexes, no altered constraints — so
-- the statements below were taken verbatim from a fresh `--from-empty`
-- diff's output. Not applied or verified against a real database. Run
-- `npx prisma migrate deploy` once Postgres is reachable, then re-verify
-- before relying on it.
--
-- Phase 7 (SOC Dashboard Aggregation APIs): the dashboard's summary
-- (criticalAlerts) and severity-distribution endpoints filter/group Alert
-- by severity within a createdAt range — not served by the existing
-- [severity, status] index, which doesn't include createdAt. The trends
-- endpoint's per-bucket alert/incident counts and the timeline endpoint's
-- "recent alerts"/"recent incidents" both range-scan createdAt alone with
-- no other equality filter — neither table had a bare createdAt index
-- before this (SecurityEvent already has one, added in Phase 4, for the
-- identical reason). See docs/architecture.md's "Dashboard Aggregation &
-- Metric Definitions".

-- CreateIndex
CREATE INDEX "Alert_severity_createdAt_idx" ON "Alert"("severity", "createdAt");

-- CreateIndex
CREATE INDEX "Alert_createdAt_idx" ON "Alert"("createdAt");

-- CreateIndex
CREATE INDEX "Incident_createdAt_idx" ON "Incident"("createdAt");
