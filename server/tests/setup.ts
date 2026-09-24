/**
 * tests/integration/health.test.ts deliberately exercises ioredis's
 * reconnect path against an unreachable Redis (Docker is unavailable in
 * this environment — see docs/database-schema.md). ioredis's background
 * retry timers can reject an internal promise slightly after the specific
 * command that triggered them already resolved via its own try/catch in
 * services/health.service.ts, which otherwise surfaces as harmless
 * "Unhandled Rejection" noise for this one, understood, expected case.
 * Anything else still fails the run loudly.
 */
process.on('unhandledRejection', (reason) => {
  if (reason instanceof Error && reason.name === 'MaxRetriesPerRequestError') {
    return;
  }
  console.error('Unhandled Rejection:', reason);
  process.exitCode = 1;
});
