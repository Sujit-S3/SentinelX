-- Generated offline (no reachable PostgreSQL instance — Docker Desktop
-- not installed; same documented constraint as the initial migration).
-- Verified by computing the full current-schema DDL via
-- `prisma migrate diff --from-empty --to-schema-datamodel` and diffing it
-- against 20260921000000_init_foundation_schema/migration.sql to isolate
-- exactly this delta (one column, two indexes) — not applied or verified
-- against a real database. Run `npx prisma migrate deploy` once Postgres
-- is reachable, then re-verify before relying on it.

-- AlterTable
ALTER TABLE "SecurityEvent" ADD COLUMN "severity" "AlertSeverity" NOT NULL DEFAULT 'LOW';

-- CreateIndex
CREATE INDEX "SecurityEvent_severity_createdAt_idx" ON "SecurityEvent"("severity", "createdAt");

-- CreateIndex
CREATE INDEX "SecurityEvent_createdAt_idx" ON "SecurityEvent"("createdAt");
