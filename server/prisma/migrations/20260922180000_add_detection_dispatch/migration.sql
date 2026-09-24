-- Generated offline (no reachable PostgreSQL instance — Docker Desktop not
-- installed; same documented constraint as every prior migration). The
-- exact type/table/index/constraint definitions below were taken verbatim
-- from the output of `prisma migrate diff --from-empty --to-schema-datamodel`
-- against the current schema (which necessarily regenerates the whole
-- database from scratch, not just this delta, since there is no reachable
-- shadow database to diff the prior migration state against) — not applied
-- or verified against a real database. Run `npx prisma migrate deploy` once
-- Postgres is reachable, then re-verify before relying on it.
--
-- Phase 5 reliability remediation (Issue 1 — detection job loss): adds the
-- durable dispatch/outbox record that SecurityEvent creation now writes in
-- the same transaction, so the intent to run detection can never be lost
-- solely because Redis/BullMQ was unavailable at creation time. See
-- docs/architecture.md's "Detection Reliability & Dispatch".
--
-- No changes were needed for Issue 2 (alert evidence association) — the
-- uniqueness constraint that prevents duplicate AlertEvent rows already
-- existed as AlertEvent's composite primary key (@@id([alertId, eventId]),
-- from the original Phase 2 schema); see docs/database-schema.md.

-- CreateEnum
CREATE TYPE "DetectionDispatchStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "DetectionDispatch" (
    "id" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "status" "DetectionDispatchStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMPTZ(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "DetectionDispatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DetectionDispatch_eventId_key" ON "DetectionDispatch"("eventId");

-- CreateIndex
CREATE INDEX "DetectionDispatch_status_availableAt_idx" ON "DetectionDispatch"("status", "availableAt");

-- AddForeignKey
ALTER TABLE "DetectionDispatch" ADD CONSTRAINT "DetectionDispatch_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "SecurityEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
