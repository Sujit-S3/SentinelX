# Deploy the actual SentinelX application (on-demand pilot)

This is the actual authenticated SOC application, not the static portfolio sandbox. It includes the existing client, Express API, BullMQ worker/dispatcher, PostgreSQL and Valkey. The settings below document a **zero-cost, private-account, synthetic-data pilot**. A restricted on-demand deployment using Render and Aiven was verified healthy in December 2026; this is not a continuously monitored SOC, and availability is subject to free-tier sleep and provider limits. These setup instructions remain applicable for reproducing a separate pilot.

## Free-tier prerequisites and limits

- [Render Free web service](https://render.com/docs/free): 512 MB, 0.1 CPU, spins down after 15 minutes without inbound requests, shares 750 instance hours/month with the owner's other free web services. Detection pauses when the process sleeps; do not use keep-alive traffic to evade limits.
- [Aiven Free PostgreSQL](https://aiven.io/docs/products/postgresql/concepts/pg-free-tier): 1 GB disk, 20 max connections, no SLA. Select the Free plan explicitly, create a new database named `sentinelx_pilot`. Do not attach an existing database. Download the project CA certificate.
- [Aiven Free Valkey](https://aiven.io/docs/products/valkey/concepts/valkey-free-tier): default no-eviction policy documented [here](https://aiven.io/docs/products/valkey/concepts/memory-usage), 1 GB RAM, about 512 MB maxmemory. Verify actual `maxmemory-policy=noeviction` and compatibility with [BullMQ](https://docs.bullmq.io/guide/connections). Aiven may display the TLS URI as `valkeys://`; change only that scheme to `rediss://` for ioredis, preserving the username, encoded password, hostname, and port. Do not disable certificate verification. Aiven can switch off inactive free services and offers no SLA; the owner can power them back on.
- No payment method or paid add-on is required. Free availability, actual latency, memory fit, and compatibility still need to be measured with this app. Keep only invented training data; this is not appropriate infrastructure for real credentials, telemetry, or security operations.

## Owner: create and bootstrap once, privately

1. Create the two explicitly Free Aiven services. In the PostgreSQL service, create `sentinelx_pilot` and download the Aiven project CA PEM. Configure trusted source IP restrictions where available. Use a project/service dedicated to this pilot, not shared production data.
2. Obtain direct PostgreSQL and TLS Valkey connection URIs in their dashboards. Keep both private. Prisma v6 documents `sslmode=require&sslcert=<PEM path>&sslaccept=strict` in its [PostgreSQL connector documentation](https://www.prisma.io/docs/orm/v6/overview/databases/postgresql). Configure the CA path for the computer running Prisma. Do not use unverified TLS or share connection strings in chat.
3. On your private computer after checkout, `npm ci`, `npm run prisma:generate -w server`, and `npm run build:server`. Set `DATABASE_URL` privately for the newly created database only, then run `npm run prisma:migrate:deploy -w server`. This deliberately applies the committed migrations, not a schema reset.
4. Set `PILOT_BOOTSTRAP_CONFIRM=CREATE_EMPTY_SYNTHETIC_PILOT` and set each of `PILOT_ADMIN_EMAIL`, `PILOT_ADMIN_PASSWORD`, `PILOT_ANALYST_EMAIL`, `PILOT_ANALYST_PASSWORD`, `PILOT_VIEWER_EMAIL`, `PILOT_VIEWER_PASSWORD` in the local process only. Use three distinct private emails and distinct random passwords of at least 24 characters. Never use the README's local seed passwords in a hosted service. Generate passwords with a password manager or local cryptographic RNG. Run:

   ```sh
   node server/dist/scripts/bootstrapPilot.js
   ```

   This one-time script creates three roles and 12 fictional failed-login events with outbox records, only in an empty `sentinelx_pilot` database with verified TLS configuration. It never logs the credentials and refuses to overwrite existing accounts or events. Unset the confirmation and passwords after use. **Never run the normal development seed or set SEED_ALLOW_PRODUCTION on this hosting service.** If startup is delayed beyond the detector time window, generate fresh synthetic events as the private Analyst after the worker is healthy, instead of rerunning bootstrap.

## Render settings (one Node web service, Free plan)

Connect the actual SentinelX GitHub repo only after its CI is green. Set root directory blank (monorepo root) and Runtime Node, instance type Free, Node 22. No separate public frontend needed: the production-built client is served on the same origin as the existing API, preserving the Secure, HttpOnly, SameSite=Strict refresh cookie.

**Build command**:

```sh
npm ci --include=dev && npm run prisma:generate -w server && npm run build:server && VITE_API_URL='' VITE_PUBLIC_REGISTRATION_ENABLED=false npm run build:client
```

**Start command**:

```sh
sh scripts/start-pilot.sh
```

For the initial Render deployment only, the owner can set the seven one-time bootstrap variables from the previous section directly in Render's private environment UI (rather than running a command on their computer). The startup wrapper fails closed on an incorrect database name, missing verified TLS CA, absent rediss URI, enabled public registration, missing or reused JWT secrets, or invalid HTTPS origin. It runs migrations and the explicit bootstrap before starting the app only while the confirmation is present. If that exact private bootstrap already succeeded, the script refuses all writes and skips safely on restart. After the first healthy deployment, remove the confirmation plus all six PILOT role email/password settings together; keep the credentials in your own password manager. Redeploy and verify again. Routine starts never seed/reset/migrate. For later schema upgrades, run the migrations deliberately against the dedicated database before deploying.

Health check path `/health/ready`. Environment variables (no values containing secrets belong in Git):

| Name | Value or instruction |
| --- | --- |
| NODE_ENV | production |
| NODE_VERSION | 22 |
| API_PORT | 10000 (Render port) |
| SERVE_CLIENT | true |
| PUBLIC_REGISTRATION_ENABLED | false |
| CLIENT_URL | exact Render HTTPS public origin |
| CORS_ORIGIN | same exact HTTPS origin |
| DATABASE_URL | private direct URI for sentinelx_pilot, verified TLS with project CA |
| REDIS_URL | private Aiven Valkey rediss:// URI |
| JWT_ACCESS_SECRET | own random 32-byte hex or longer secret |
| JWT_REFRESH_SECRET | a different random secret |
| DATABASE_CONNECTION_LIMIT | 4 |
| DATABASE_CONNECT_TIMEOUT_SECONDS | 10 |
| DETECTION_WORKER_CONCURRENCY | 1 (start small, measure latency/memory) |
| LOG_LEVEL | info |

For database TLS add the downloaded Aiven CA as a Render **Secret File** named `aiven-ca.pem` and configure the URL query with the file's absolute mounted path `/etc/secrets/aiven-ca.pem` (percent-encode as necessary), `sslmode=require`, `sslaccept=strict`. Render docs: [environment variables and secret files](https://render.com/docs/configure-environment-variables). Only set bootstrap password variables on Render for the explicit first-run path described above, then remove all seven together after success. Do not enable public registration or share any pilot user credential.

The client routes explicitly send `X-Robots-Tag: noindex, nofollow`. Existing authenticated API routes and JSON 404s remain separate. Request IP attribution currently trusts only the direct connection (not arbitrary proxy headers); on Render, proxy IP grouping can make IP-based limits affect multiple visitors. Do not relax these controls. A broadly public deployment would require exactly verified trusted proxy topology and abuse/load testing. This pilot is for a few invited private users, with only synthetic events.

## Acceptance before use

- Verify `/health/ready` gives 200 and actual client /login responds; unknown /api paths must remain JSON 404. Confirm /api/auth/register is 403 and no registration link is displayed.
- Sign in privately as Admin, wait for the worker, open Alerts and select the seeded brute-force alert. Mark acknowledged, then resolved. Refresh and confirm persisted status and Audit Logs.
- Sign out and sign in as Analyst; confirm triage works but Admin-only Users/Audit Logs unavailable. Sign in as Viewer; confirm no mutation controls and API denies changes with 403.
- Confirm real six detector implementation and actual synthetic detector pipeline via the repository's GitHub live-acceptance job. Reputation and geolocation use the built-in deterministic mock providers unless separate optional real provider keys are configured. Do not represent mock-provider findings as real threat intelligence.
- Check memory and API latency with a few requests, inspect queue recovery after service spin-down and startup, and ensure no real data exists. A failed health check or exceeded free quota is a blocker, not permission to switch to a paid plan.

## Local original guide

For the user's original local walkthrough, no external providers or deployment are needed: in a fresh private checkout, copy .env.example to .env and server/.env **before** Docker Compose, generate two separate JWT secrets privately, run `npm ci`, `docker compose up -d`, confirm both services healthy, `npm run prisma:generate -w server`, `npm run prisma:migrate:deploy -w server`, `npm run db:seed`, `npm run dev:server`; in a second terminal `npm run dev:client`, then open http://localhost:5173. Use the original local-only instructions or set distinct SEED_*_PASSWORD overrides in the local process. Do not overwrite an existing .env or remove existing Docker volumes. Never expose local dev services to the internet.
