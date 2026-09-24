import { prisma } from '../repositories/prismaClient';
import { redis } from '../utils/redisClient';

export type DependencyStatus = 'ok' | 'error';

/**
 * `$queryRaw` here is Prisma's tagged-template form (parameterized, no
 * string interpolation of any kind) used purely as a connectivity probe —
 * not a query-builder escape hatch. There is no user input involved.
 */
export async function checkDatabaseHealth(): Promise<DependencyStatus> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return 'ok';
  } catch {
    return 'error';
  }
}

export async function checkRedisHealth(): Promise<DependencyStatus> {
  try {
    const pong = await redis.ping();
    return pong === 'PONG' ? 'ok' : 'error';
  } catch {
    return 'error';
  }
}
