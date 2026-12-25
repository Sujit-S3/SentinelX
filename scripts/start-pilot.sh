#!/bin/sh
set -eu
node scripts/check-pilot-env.mjs
if [ -n "${PILOT_BOOTSTRAP_CONFIRM:-}" ]; then
  # Free-tier Render lacks a pre-deploy command; explicitly migrate only on
  # first start while the owner has set the one-time confirmation. The
  # guard above rejects non-dedicated DBs before any database operation.
  if ! npm run prisma:migrate:deploy -w server >/dev/null 2>&1; then
    echo 'Hosted pilot migration failed. Check the dedicated database, TLS, and connection settings.'
    exit 1
  fi
  node server/dist/scripts/bootstrapPilot.js
fi
# No bootstrap or migration on routine starts once confirmation is removed.
cd server
exec node dist/server.js
