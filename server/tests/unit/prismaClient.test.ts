import { describe, expect, it } from 'vitest';
import { prisma } from '../../src/repositories/prismaClient';

// Instantiating PrismaClient does not open a connection (that happens on
// $connect()/first query), so this is safe to run without a live database.
describe('prisma client', () => {
  it('initializes a single client exposing the expected models', () => {
    expect(prisma).toBeDefined();
    expect(typeof prisma.$connect).toBe('function');
    expect(typeof prisma.$disconnect).toBe('function');
    expect(typeof prisma.$queryRaw).toBe('function');
    expect(typeof prisma.user.findMany).toBe('function');
    expect(typeof prisma.securityEvent.findMany).toBe('function');
    expect(typeof prisma.alert.findMany).toBe('function');
    expect(typeof prisma.incident.findMany).toBe('function');
    expect(typeof prisma.auditLog.findMany).toBe('function');
    expect(typeof prisma.reputationCache.findMany).toBe('function');
  });
});
