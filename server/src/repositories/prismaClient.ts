import { PrismaClient } from '@prisma/client';
import { config } from '../config';
import { logger } from '../utils/logger';

/**
 * The one PrismaClient instance for the whole application. Repositories
 * (later phases) import `prisma` from here — nothing else constructs its
 * own client. Cached on `globalThis` in development so `tsx watch` hot
 * reloads reuse the same client instead of opening a new connection pool
 * on every file save.
 */
declare global {
  var __sentinelxPrisma: PrismaClient | undefined;
}

function buildDatabaseUrl(): string {
  const url = new URL(config.database.url);
  if (config.database.connectionLimit !== undefined) {
    url.searchParams.set('connection_limit', String(config.database.connectionLimit));
  }
  if (config.database.poolTimeoutSeconds !== undefined) {
    url.searchParams.set('pool_timeout', String(config.database.poolTimeoutSeconds));
  }
  url.searchParams.set('connect_timeout', String(config.database.connectTimeoutSeconds));
  return url.toString();
}

function createPrismaClient() {
  const client = new PrismaClient({
    datasources: { db: { url: buildDatabaseUrl() } },
    log: [
      { level: 'warn', emit: 'event' },
      { level: 'error', emit: 'event' },
    ],
  });

  // Route Prisma's own diagnostics through the structured app logger
  // instead of the plain-text console output it uses by default.
  client.$on('warn', (e) => logger.warn({ prisma: e }, e.message));
  client.$on('error', (e) => logger.error({ prisma: e }, e.message));

  return client;
}

export const prisma = globalThis.__sentinelxPrisma ?? createPrismaClient();

if (config.env.isDevelopment) {
  globalThis.__sentinelxPrisma = prisma;
}

export async function connectDatabase(): Promise<void> {
  await prisma.$connect();
  logger.info('Database connected');
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
  logger.info('Database disconnected');
}
