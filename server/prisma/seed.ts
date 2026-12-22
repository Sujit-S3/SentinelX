/**
 * Development/demo seed.
 *
 * Public registration only ever creates VIEWER accounts (see
 * src/services/auth.service.ts), so without this seed there is no way to
 * bootstrap the first ADMIN/ANALYST. This script idempotently upserts one
 * demo account per role plus a small set of sample LOGIN_FAILURE events
 * (with PENDING detection-dispatch rows, exactly as the ingestion path
 * creates them) so the brute-force detector produces a real alert the
 * first time the server/worker runs.
 *
 * Demo passwords are for LOCAL DEVELOPMENT ONLY. Override them via
 * SEED_ADMIN_PASSWORD / SEED_ANALYST_PASSWORD / SEED_VIEWER_PASSWORD, and
 * never run this against a production database: it refuses to run when
 * NODE_ENV=production unless SEED_ALLOW_PRODUCTION=true is set explicitly.
 *
 * Run:  npx prisma db seed   (from server/, DATABASE_URL must be set)
 */
import { PrismaClient, type Role } from '@prisma/client';
import argon2 from 'argon2';

const prisma = new PrismaClient();

// Same Argon2id parameters as src/services/password.service.ts.
const ARGON2_OPTIONS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 19456, // 19 MiB
  timeCost: 2,
  parallelism: 1,
};

interface DemoUser {
  email: string;
  name: string;
  role: Role;
  password: string;
}

const DEMO_USERS: DemoUser[] = [
  {
    email: 'admin@sentinelx.local',
    name: 'Demo Admin',
    role: 'ADMIN',
    password: process.env.SEED_ADMIN_PASSWORD ?? 'Admin@12345',
  },
  {
    email: 'analyst@sentinelx.local',
    name: 'Demo Analyst',
    role: 'ANALYST',
    password: process.env.SEED_ANALYST_PASSWORD ?? 'Analyst@12345',
  },
  {
    email: 'viewer@sentinelx.local',
    name: 'Demo Viewer',
    role: 'VIEWER',
    password: process.env.SEED_VIEWER_PASSWORD ?? 'Viewer@12345',
  },
];

// Fixed UUIDs make the sample events idempotent across seed re-runs.
const SAMPLE_EVENT_IDS = Array.from(
  { length: 12 },
  (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
);
const SAMPLE_SOURCE_IP = '203.0.113.77'; // TEST-NET-3, documentation range

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production' && process.env.SEED_ALLOW_PRODUCTION !== 'true') {
    throw new Error(
      'Refusing to seed demo accounts with NODE_ENV=production. ' +
        'Set SEED_ALLOW_PRODUCTION=true only if you really mean it.',
    );
  }

  for (const demo of DEMO_USERS) {
    const passwordHash = await argon2.hash(demo.password, ARGON2_OPTIONS);
    const user = await prisma.user.upsert({
      where: { email: demo.email },
      update: { name: demo.name, role: demo.role, isActive: true, passwordHash },
      create: {
        email: demo.email,
        name: demo.name,
        role: demo.role,
        isActive: true,
        passwordHash,
      },
    });
    console.log(`Seeded ${user.role} user: ${user.email}`);
  }

  // 12 failed logins from one IP inside the default brute-force window
  // (threshold 10 / 300s) so detection raises a BRUTE_FORCE_LOGIN alert.
  const now = Date.now();
  for (const [index, id] of SAMPLE_EVENT_IDS.entries()) {
    const createdAt = new Date(now - (SAMPLE_EVENT_IDS.length - index) * 10_000);
    await prisma.securityEvent.upsert({
      where: { id },
      update: { createdAt },
      create: {
        id,
        type: 'LOGIN_FAILURE',
        severity: 'MEDIUM',
        sourceIp: SAMPLE_SOURCE_IP,
        userAgent: 'SentinelX seed (demo data)',
        metadata: { seeded: true, scenario: 'brute-force-demo' },
        createdAt,
        detectionDispatch: { create: { status: 'PENDING' } },
      },
    });
  }
  console.log(
    `Seeded ${SAMPLE_EVENT_IDS.length} sample LOGIN_FAILURE events from ${SAMPLE_SOURCE_IP}. ` +
      'Start the server and the detection worker will raise a brute-force alert.',
  );
  console.log('Demo passwords are documented in README.md — change them outside local dev.');
}

main()
  .catch((error: unknown) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
