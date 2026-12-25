import { Prisma, PrismaClient, type Role } from '@prisma/client';
import { z } from 'zod';
import { hashPassword, verifyPassword } from '../services/password.service';

/** Explicit, one-time bootstrap of a new dedicated synthetic pilot database.
 * Never invoked by server startup/build; never runs on a populated database.
 * No user or password defaults, no credentials or database URLs printed.
 */
async function main(): Promise<void> {
  if (process.env.PILOT_BOOTSTRAP_CONFIRM !== 'CREATE_EMPTY_SYNTHETIC_PILOT') {
    throw new Error('Explicit synthetic pilot bootstrap confirmation required');
  }
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (
    url.pathname !== '/sentinelx_pilot' ||
    url.searchParams.get('sslmode') !== 'require' ||
    url.searchParams.get('sslaccept') !== 'strict' ||
    !url.searchParams.get('sslcert')
  ) {
    throw new Error('Bootstrap requires a dedicated sentinelx_pilot database with verified TLS');
  }
  const roles: Role[] = ['ADMIN', 'ANALYST', 'VIEWER'];
  const accounts = roles.map((role) => {
    const email = z
      .email()
      .max(255)
      .safeParse(process.env['PILOT_' + role + '_EMAIL']?.trim().toLowerCase());
    const password = z
      .string()
      .min(24)
      .max(128)
      .safeParse(process.env['PILOT_' + role + '_PASSWORD']);
    if (!email.success || !password.success)
      throw new Error('Missing valid private account settings for ' + role);
    return { role, email: email.data, password: password.data };
  });
  if (
    new Set(accounts.map((account) => account.email)).size !== roles.length ||
    new Set(accounts.map((account) => account.password)).size !== roles.length
  ) {
    throw new Error('All three emails and passwords must be distinct');
  }
  const users: Prisma.UserCreateManyInput[] = [];
  for (const { role, email, password } of accounts) {
    users.push({
      role,
      email,
      name: 'Pilot ' + role.toLowerCase(),
      passwordHash: await hashPassword(password),
    });
  }
  const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try {
    const created = await db.$transaction(
      async (tx) => {
        const existing = await tx.user.findMany();
        // A restart during the expressly enabled bootstrap may see its own
        // completed transaction. Only skip if all three exact private accounts
        // match; never update, reset or create anything in a non-empty DB.
        if (existing.length === 3) {
          let exact = true;
          for (const account of accounts) {
            const match = existing.find(
              (user) => user.email === account.email && user.role === account.role && user.isActive,
            );
            if (!match || !(await verifyPassword(match.passwordHash, account.password)))
              exact = false;
          }
          if (exact) return false;
        }
        if (existing.length || (await tx.securityEvent.count()) || (await tx.alert.count())) {
          throw new Error(
            'Pilot database is not empty. Refusing to overwrite any account or telemetry.',
          );
        }
        await tx.user.createMany({ data: users });
        const now = Date.now();
        for (let i = 0; i < 12; i += 1) {
          await tx.securityEvent.create({
            data: {
              type: 'LOGIN_FAILURE',
              severity: 'MEDIUM',
              sourceIp: '203.0.113.42',
              createdAt: new Date(now - (12 - i) * 1000),
              metadata: { synthetic: true, scenario: 'brute-force-pilot' },
              detectionDispatch: { create: { status: 'PENDING' } },
            },
          });
        }
        return true;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 },
    );
    console.log(
      created
        ? 'Created three private role accounts and 12 synthetic events in the empty pilot database.'
        : 'Private role bootstrap already completed; no writes performed.',
    );
  } finally {
    await db.$disconnect();
  }
}
void main().catch(() => {
  // Do not print driver errors or validation values: they may contain secrets.
  console.error(
    'Pilot bootstrap refused or failed. Check dedicated empty database, TLS and private account settings.',
  );
  process.exitCode = 1;
});
