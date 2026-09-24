-- Generated offline (no reachable PostgreSQL instance — Docker Desktop not
-- installed; same documented constraint as every prior migration). Unlike
-- earlier migrations, this one is NOT a verbatim slice of a fresh
-- `--from-empty` regeneration: that approach only produces `CREATE TABLE`/
-- `CREATE INDEX` statements for a brand-new database, but this migration
-- needs to *alter* constraints/indexes that the original init migration
-- already created. The statements below were hand-written to express
-- exactly that delta, then cross-checked against a fresh `--from-empty`
-- diff's output for the *target* index/constraint names and definitions
-- (so e.g. `Alert_sourceIp_createdAt_idx`'s exact column list matches what
-- Prisma itself would generate) — not applied or verified against a real
-- database. Run `npx prisma migrate deploy` once Postgres is reachable,
-- then re-verify before relying on it.
--
-- Phase 6 (Alert Management & Incident Response):
--   1. IncidentAlert's primary key changes from the composite
--      (incidentId, alertId) to alertId alone — the structural expression
--      of "an alert belongs to at most one incident," which is what makes
--      promotion idempotent and safe under concurrent requests (see
--      docs/architecture.md's "Alert Management & Incident Response").
--      Dropping and re-adding the primary-key constraint is safe here
--      specifically because no live data exists anywhere for this project
--      to violate the new, stricter constraint.
--   2. Alert.assignedToId's index is upgraded to include createdAt (the
--      alert-search API filters by assignee and sorts by createdAt in the
--      same query); a new Alert.sourceIp index is added (a real, newly
--      supported search filter, not speculative).
--   3. Incident.assignedToId's index is upgraded the same way; a new
--      Incident.createdById index is added (also a real, newly supported
--      search filter).
--   4. IncidentAlert gains an explicit index on incidentId — previously
--      served incidentally by the composite primary key's leading column,
--      which no longer exists now that alertId alone is the key.

-- AlterTable: IncidentAlert primary key
ALTER TABLE "IncidentAlert" DROP CONSTRAINT "IncidentAlert_pkey";
ALTER TABLE "IncidentAlert" ADD CONSTRAINT "IncidentAlert_pkey" PRIMARY KEY ("alertId");

-- DropIndex: superseded by the composite indexes below
DROP INDEX "Alert_assignedToId_idx";
DROP INDEX "Incident_assignedToId_idx";

-- CreateIndex
CREATE INDEX "Alert_assignedToId_createdAt_idx" ON "Alert"("assignedToId", "createdAt");

-- CreateIndex
CREATE INDEX "Alert_sourceIp_createdAt_idx" ON "Alert"("sourceIp", "createdAt");

-- CreateIndex
CREATE INDEX "Incident_assignedToId_createdAt_idx" ON "Incident"("assignedToId", "createdAt");

-- CreateIndex
CREATE INDEX "Incident_createdById_createdAt_idx" ON "Incident"("createdById", "createdAt");

-- CreateIndex
CREATE INDEX "IncidentAlert_incidentId_idx" ON "IncidentAlert"("incidentId");
