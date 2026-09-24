-- Generated offline (no reachable PostgreSQL instance — Docker Desktop not
-- installed; same documented constraint as every prior migration). The
-- exact column/index definitions below were taken verbatim from the output
-- of `prisma migrate diff --from-empty --to-schema-datamodel` against the
-- current schema (which necessarily regenerates the whole database from
-- scratch, not just this delta, since there is no reachable shadow
-- database to diff the prior migration state against) — not applied or
-- verified against a real database. Run `npx prisma migrate deploy` once
-- Postgres is reachable, then re-verify before relying on it.
--
-- Phase 5 (Detection Engine & Threat Analysis): the Alert model had no way
-- to identify which detector produced it, no idempotency mechanism to
-- prevent duplicate-alert storms from re-evaluating the same finding, and
-- no structured place to store detector evidence. This adds exactly those
-- three fields — see docs/architecture.md's "Detection Engine Architecture"
-- and services/alert.service.ts.
--
-- ruleId/dedupeKey are NOT NULL with no default (unlike SecurityEvent
-- .severity in an earlier migration, which defaulted existing rows to
-- LOW): every Alert row from this point forward is created exclusively by
-- AlertService.createAlertFromFinding, which always supplies both — there
-- is no valid "legacy" Alert state lacking them, and (per the migration
-- history above) no environment has ever had real Alert rows to backfill.

-- AlterTable
ALTER TABLE "Alert" ADD COLUMN "dedupeKey" TEXT NOT NULL;
ALTER TABLE "Alert" ADD COLUMN "metadata" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "Alert" ADD COLUMN "ruleId" TEXT NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Alert_dedupeKey_key" ON "Alert"("dedupeKey");

-- CreateIndex
CREATE INDEX "Alert_ruleId_createdAt_idx" ON "Alert"("ruleId", "createdAt");
