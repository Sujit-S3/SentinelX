import { defineConfig } from 'vitest/config';

// Dummy, obviously-fake values so `npm test` is self-contained and needs
// neither a real .env file nor a live Postgres/Redis instance for the
// scaffolding-only checks that exist so far.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['./tests/setup.ts'],
    env: {
      NODE_ENV: 'test',
      API_PORT: '4000',
      DATABASE_URL: 'postgresql://sentinelx:test@localhost:5432/sentinelx_test',
      REDIS_URL: 'redis://localhost:6379',
      JWT_ACCESS_SECRET: 'test-only-access-secret-do-not-use-in-prod-00',
      JWT_REFRESH_SECRET: 'test-only-refresh-secret-do-not-use-in-prod-0',
      CLIENT_URL: 'http://localhost:5173',
      CORS_ORIGIN: 'http://localhost:5173',
    },
  },
});
