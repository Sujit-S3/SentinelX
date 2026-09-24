import type { DetectionDispatch, DetectionDispatchStatus } from '@prisma/client';
import { prisma } from './prismaClient';

const MAX_ERROR_LENGTH = 500;

/** Never store an unbounded stack trace/message — DetectionDispatch.lastError
 *  is a TEXT column with no DB-level length constraint, so the bound is
 *  applied here rather than risking a surprising insert failure. */
export function truncateError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.length > MAX_ERROR_LENGTH ? `${message.slice(0, MAX_ERROR_LENGTH)}…` : message;
}

export interface RescheduleInput {
  status: DetectionDispatchStatus;
  attempts: number;
  availableAt: Date;
  lastError: string;
}

export const detectionDispatchRepository = {
  /** PENDING rows due now, oldest first, bounded by `limit` — the
   *  recovery loop's core query. */
  findDueForDispatch(now: Date, limit: number): Promise<DetectionDispatch[]> {
    return prisma.detectionDispatch.findMany({
      where: { status: 'PENDING', availableAt: { lte: now } },
      orderBy: { availableAt: 'asc' },
      take: limit,
    });
  },

  /** PROCESSING rows that haven't been updated since `staleBefore` — a row
   *  that has sat in PROCESSING far longer than a detection job's normal
   *  runtime is treated as abandoned (e.g. Redis lost the job after
   *  accepting it, or the process that claimed it crashed). */
  findStaleProcessing(staleBefore: Date, limit: number): Promise<DetectionDispatch[]> {
    return prisma.detectionDispatch.findMany({
      where: { status: 'PROCESSING', updatedAt: { lt: staleBefore } },
      orderBy: { updatedAt: 'asc' },
      take: limit,
    });
  },

  /** Atomically transitions PENDING -> PROCESSING via a conditional UPDATE
   *  (not a SELECT-then-UPDATE) — Postgres serializes concurrent UPDATEs
   *  targeting the same row, so at most one caller ever observes
   *  `count > 0` for a given row. Returns false if the row was no longer
   *  PENDING (already claimed elsewhere, or in a different state); the
   *  caller must skip it, never retry the claim itself. This is the
   *  primitive that makes it safe for the same dispatch record to be
   *  encountered by both the immediate fast-path and the recovery sweep. */
  async claimPending(id: string): Promise<boolean> {
    const result = await prisma.detectionDispatch.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'PROCESSING' },
    });
    return result.count > 0;
  },

  /** Same conditional-UPDATE pattern as claimPending, guarding the
   *  opposite direction: only reschedules a row still found in PROCESSING
   *  at write time, so a row that legitimately completed (or was already
   *  rescheduled) between the staleness query and this call is never
   *  clobbered. */
  async rescheduleIfStillProcessing(id: string, patch: RescheduleInput): Promise<boolean> {
    const result = await prisma.detectionDispatch.updateMany({
      where: { id, status: 'PROCESSING' },
      data: patch,
    });
    return result.count > 0;
  },

  /** Unconditional — used only where the caller already exclusively owns
   *  the row at this point (the worker reporting the outcome of the one
   *  BullMQ job it just ran, or the fast-path/sweep reporting an
   *  enqueue-attempt failure immediately after itself winning the
   *  claimPending race). No other writer contends for the row at that
   *  moment, so there is nothing to condition on. */
  reschedule(id: string, patch: RescheduleInput): Promise<DetectionDispatch> {
    return prisma.detectionDispatch.update({ where: { id }, data: patch });
  },

  markCompletedByEventId(eventId: string): Promise<DetectionDispatch> {
    return prisma.detectionDispatch.update({
      where: { eventId },
      data: { status: 'COMPLETED', processedAt: new Date() },
    });
  },

  findByEventId(eventId: string): Promise<DetectionDispatch | null> {
    return prisma.detectionDispatch.findUnique({ where: { eventId } });
  },
};
