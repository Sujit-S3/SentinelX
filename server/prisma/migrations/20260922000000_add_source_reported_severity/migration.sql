-- Generated offline (no reachable PostgreSQL instance — Docker Desktop
-- not installed; same documented constraint as every prior migration).
-- The exact column definition below was taken verbatim from the output
-- of `prisma migrate diff --from-empty --to-schema-datamodel` against
-- the current schema (which necessarily regenerates the whole database
-- from scratch, not just this delta, since there is no reachable shadow
-- database to diff the prior migration state against) — not applied or
-- verified against a real database. Run `npx prisma migrate deploy` once
-- Postgres is reachable, then re-verify before relying on it.
--
-- Part of the Phase 4 severity-trust-boundary remediation: separates the
-- authoritative `severity` column (unchanged, still trusted-callers-only)
-- from this new, always-nullable, non-authoritative field capturing what
-- a manual API caller optionally claimed. See docs/architecture.md's
-- "Security Event Severity Trust Model".

-- AlterTable
ALTER TABLE "SecurityEvent" ADD COLUMN "sourceReportedSeverity" "AlertSeverity";
