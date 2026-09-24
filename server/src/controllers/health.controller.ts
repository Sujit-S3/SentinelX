import type { Request, Response } from 'express';
import { checkDatabaseHealth, checkRedisHealth } from '../services/health.service';
import { asyncHandler } from '../utils/asyncHandler';

/**
 * Liveness: "is the process alive". Must never depend on the database or
 * Redis — an orchestrator uses this to decide whether to kill/restart the
 * container, which should not happen just because a dependency is down.
 */
export const getLiveness = asyncHandler(async (_req: Request, res: Response) => {
  res.status(200).json({ status: 'ok', service: 'sentinelx-api' });
});

/**
 * Readiness: "can this instance serve real traffic right now". Used by an
 * orchestrator to gate routing, so it must actually check dependencies and
 * return a non-2xx status when they're unavailable.
 */
export const getReadiness = asyncHandler(async (_req: Request, res: Response) => {
  const [database, redis] = await Promise.all([checkDatabaseHealth(), checkRedisHealth()]);
  const isReady = database === 'ok' && redis === 'ok';
  res.status(isReady ? 200 : 503).json({
    status: isReady ? 'ready' : 'not_ready',
    checks: { database, redis },
  });
});

/**
 * General-purpose summary for simple uptime monitors: always 200 while the
 * process is up (liveness semantics), with a best-effort dependency
 * snapshot attached rather than gating the status code on it.
 */
export const getHealth = asyncHandler(async (_req: Request, res: Response) => {
  const [database, redis] = await Promise.all([checkDatabaseHealth(), checkRedisHealth()]);
  res.status(200).json({
    status: 'ok',
    service: 'sentinelx-api',
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    dependencies: { database, redis },
  });
});
