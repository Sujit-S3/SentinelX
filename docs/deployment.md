# SentinelX Deployment

> **Re-verification note**: the live-verification claims below are from the
> original Phase 11/remediation environment. Docker was not available in
> the environment where this checkout was restored, so the compose files
> and Dockerfiles were not re-verified there — build and smoke-test them
> in your own environment before production use.

This document covers three distinct things, clearly separated:

1. **The Docker Compose local-development deployment** (`docker-compose.
   yml`) — Postgres + Redis only; the app itself runs on the host via
   `npm run dev:*`. Actually built, actually run, live-verified end to end
   in Phase 11.
2. **The Docker Compose production deployment** (`docker-compose.prod.
   yml`) — the full containerized stack (Postgres, Redis, server, client),
   hardened and live-verified end to end during remediation: multi-stage
   builds, no dev server/watcher in either runtime image, Postgres/Redis
   never exposed to the host, and a real request proven to flow browser →
   nginx (client) → server → Postgres/Redis and back.
3. **Cloud deployment preparation** — what the codebase is *ready* for
   beyond a single Docker host, and what a real cloud deployment would
   still need. **None of this has actually been deployed to any cloud
   provider.** Every item in that section is labeled preparation/
   readiness, not a completed deployment.

## Part 1 — Local Docker Compose deployment (verified)

### Prerequisites

- **Docker Desktop**, with the **WSL2** backend on Windows (`wsl --install`
  from an elevated PowerShell, then a reboot, then install Docker Desktop
  itself — this is a genuinely two-step, admin-privileged install; see
  the note at the end of this section on what to do if it isn't already
  set up).
- Node.js 22+ and npm 10+ (for running the app outside its dev-mode
  container, and for all tooling — Prisma CLI, Vitest, etc.).
- Git.

### Environment variables

Copy `.env.example` to `.env` at the repository root (read by both
`docker-compose.yml` and, via `dotenv/config`, the backend when run from
`server/` — copy it to `server/.env` too, or run the backend from the
repo root with `--env-file`). `.env` is gitignored; never commit it.

```bash
cp .env.example .env
cp .env.example server/.env
```

Generate real values for the two JWT secrets before running anything for
real (the example file's placeholders are intentionally unusable):

```bash
openssl rand -hex 32   # JWT_ACCESS_SECRET
openssl rand -hex 32   # JWT_REFRESH_SECRET (a *different* value)
```

Every variable `config/env.ts` reads is listed in `.env.example` with an
explanatory comment — see that file for the complete, current list
(general/Postgres/Redis/JWT/lockout/rate-limiting/detection-engine/
detection-dispatch/dashboard/logging/CORS/frontend groups). Nothing reads
an environment variable that isn't documented there — this was explicitly
verified in Phase 8 and re-verified in Phase 12.

### PostgreSQL and Redis

```bash
docker compose up -d
docker compose ps    # both should report "healthy" within ~10-15s
```

`docker-compose.yml` (repository root) provisions:

- **PostgreSQL 16** (`postgres:16-alpine`), health-checked via
  `pg_isready`, data persisted in the named volume
  `sentinelx_postgres_data`.
- **Redis 7** (`redis:7-alpine`), health-checked via `redis-cli ping`,
  data persisted in `sentinelx_redis_data`.

Both bind their ports to the host (`${POSTGRES_PORT}:5432`,
`${REDIS_PORT}:6379`) for direct local access — see "Production
considerations" below for why this must change for a real deployment.

**Verified in Phase 11**: both containers ran continuously, healthy, for
the full live-verification session (40+ minutes, hundreds of real
requests) with zero restarts.

### Migrations

```bash
npx prisma migrate deploy --schema server/prisma/schema.prisma
# or, from server/:
cd server && npx prisma migrate deploy
```

Applies all 8 existing migrations in order, records them in
`_prisma_migrations`. **Never** run `prisma migrate dev` against a
database you don't want schema-drift-reset — `deploy` is the
production-safe, no-drift command and is what both this doc and CI use.

`npx prisma migrate status` should report "Database schema is up to
date." `npx prisma validate` checks the schema file itself, independent
of any database connection. Both are safe to run repeatedly.

### Seed (optional, demo only)

```bash
npm run db:seed   # admin@/analyst@/viewer@sentinelx.local + 12 sample LOGIN_FAILURE events
```

Idempotent; passwords overridable via `SEED_ADMIN_PASSWORD` /
`SEED_ANALYST_PASSWORD` / `SEED_VIEWER_PASSWORD`. Refuses to run with
`NODE_ENV=production` unless `SEED_ALLOW_PRODUCTION=true`. **Demo
credentials must be changed or the accounts removed before any real
deployment.**

### Backend

```bash
cd server
npm install
npm run dev        # tsx watch, for local development
# or, for a production-shaped run:
npm run build       # tsc -p tsconfig.build.json -> dist/
npm start            # node dist/server.js
```

Startup sequence (`server.ts`): connect to Postgres → connect to Redis →
(only then) dynamically import `app.ts` and start listening → start the
detection worker → start the detection dispatcher. If either Postgres or
Redis is unreachable, the process logs a fatal error and exits
(`process.exit(1)`) rather than starting in a half-working state — see
architecture.md's "Health & readiness architecture" for the full
reasoning and the two startup bugs (now fixed) that motivated documenting
this so precisely.

The API listens on `API_PORT` (default `4000`).

### Frontend

```bash
cd client
npm install
npm run dev          # Vite dev server, http://localhost:5173
# or, for a production build:
npm run build         # -> dist/ (static assets)
npm run preview        # serves the built dist/ locally, for smoke-testing only
```

`VITE_API_URL` (default `http://localhost:4000`) is the only environment
variable the frontend reads — no backend secret is ever reachable from
client code.

### Health checks

- `GET /health/live` — process liveness only, never touches
  Postgres/Redis. What an orchestrator should use to decide whether to
  restart the container.
- `GET /health/ready` — actually checks Postgres (`SELECT 1`) and Redis
  (`PING`); `200` only if both succeed, `503` otherwise. What an
  orchestrator should use to gate traffic routing.
- `GET /health` — general summary, always `200` while the process is up,
  with a best-effort dependency snapshot attached.

All three were live-verified against genuinely healthy and genuinely
degraded infrastructure in Phase 11.

### Startup order

```
docker compose up -d          (Postgres, Redis)
   ↓ (wait for "healthy")
npx prisma migrate deploy
   ↓
npm run dev -w server  (or build+start)
   ↓
npm run dev -w client  (or build+serve dist/)
```

### Shutdown

```bash
# Backend: Ctrl+C (or your process manager's stop signal) — server.ts's
# graceful-shutdown sequence stops the detection dispatcher before the
# worker (so it stops claiming new work while the worker drains what it
# has), then closes the BullMQ queue, then disconnects Postgres/Redis.

docker compose down       # stops Postgres/Redis, keeps volumes (data preserved)
docker compose down -v    # also deletes volumes — destroys all local data, use deliberately
```

### Logs

The backend logs structured JSON (Pino) to stdout — in local dev, that's
your terminal; redirect/pipe as needed (`npm run dev > server.log 2>&1`
was used throughout Phase 11's live verification). No log line, at any
level, ever includes a password, JWT, refresh token, cookie value, or
`Authorization` header — verified by direct inspection of the full Phase
11 session log, not just asserted. Docker container logs:
`docker compose logs -f postgres` / `redis`.

### Backups

Not automated at this phase — `docker-compose.yml`'s named volumes
(`sentinelx_postgres_data`, `sentinelx_redis_data`) persist data across
container restarts (`docker compose down`, without `-v`) but there is no
scheduled dump/export. For any deployment holding data worth keeping, add
a `pg_dump` schedule (or use a managed Postgres provider's built-in
backups — see "Cloud deployment preparation" below) before relying on
this.

### Secrets

Local dev: `.env` / `server/.env`, gitignored, never committed — checked
in Phase 12's environment audit (see the final report). Production:
secrets must come from the deployment platform's own secret storage
(environment variables injected by the platform, or a dedicated secret
manager) — never a file committed to the repository, and never the
`.env.example` placeholder values used as-is.

## Part 1B — Docker Compose production deployment (verified)

`docker-compose.prod.yml` (repository root) is a separate, complete stack
— Postgres, Redis, `server`, and `client` — hardened and live-verified
during remediation, not just written. It intentionally does not touch or
reuse anything from `docker-compose.yml` (the dev stack): different
`name:` (`sentinelx-prod` vs. `sentinelx-dev`, both pinned explicitly —
see below for why that matters), different container names, different
volumes, different network.

### Architecture

```
Internet -> client (nginx, the only published port) -> server (internal only) -> postgres/redis (internal only)
```

The client container is the sole public entry point. `client/nginx.conf`
serves the built static SPA and reverse-proxies same-origin `/api/*`
requests to the `server` service over Docker's internal network — the
browser only ever talks to one origin, so production needs no CORS
configuration at all (`server`/`postgres`/`redis` publish no host ports;
confirmed with `docker port <container>` returning nothing for all
three).

### Images

- **`server/Dockerfile`**: multi-stage — `deps` (full install, for
  building) → `build` (runs `prisma generate` then `tsc`) → `prod-deps` (a
  *second*, `--omit=dev` install, plus the generated Prisma client copied
  from `build`) → `runtime` (`node:22-alpine`, only `dist/`, production
  `node_modules`, and `package.json`; runs as a non-root `sentinelx` user,
  `NODE_ENV=production`, `CMD ["node", "dist/server.js"]` — no tsx, no
  watcher, no devDependencies). Verified: `docker exec sentinelx-server-
  prod whoami` → `sentinelx`, not root.
- **`client/Dockerfile`**: multi-stage — `build` (`node:22-alpine`, `npm
  ci`, `vite build`; `VITE_API_URL` is a build ARG, defaulting to empty so
  the built bundle makes relative/same-origin requests) → `runtime`
  (`nginx:1.27-alpine` serving the static output via `client/nginx.conf`,
  nothing else).
- **`migrate`** (a `docker-compose.prod.yml` service, not a separate
  Dockerfile): reuses `server/Dockerfile`'s `build` stage specifically
  (`target: build`), which still has the `prisma` CLI and `prisma/`
  directory that the lean `runtime` stage deliberately excludes. Run
  explicitly (`docker compose -f docker-compose.prod.yml run --rm
  migrate`) — never automatically on `server` container start, which
  would race across multiple replicas.

### Running it

```bash
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml run --rm migrate
docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml ps   # all four should report healthy
```

Reads `POSTGRES_USER`/`POSTGRES_PASSWORD`/`POSTGRES_DB`/
`JWT_ACCESS_SECRET`/`JWT_REFRESH_SECRET` from the same root `.env` as the
dev stack; `DATABASE_URL`/`REDIS_URL` are *not* read from `.env` here —
`docker-compose.prod.yml` constructs them itself from those same
credentials against the internal service DNS names (`postgres`, `redis`),
since `.env`'s own `DATABASE_URL`/`REDIS_URL` point at `localhost` for the
host-based dev workflow and would not resolve inside a container.
`PROD_PUBLIC_URL`/`PROD_CLIENT_PORT` (also in `.env.example`) control the
public origin/port; the app's `CORS_ORIGIN`/`CLIENT_URL` are derived from
`PROD_PUBLIC_URL`.

**Verified live** (during remediation, not merely written): both images
built successfully; all 8 migrations applied cleanly via the `migrate`
service against a fresh production database; all four containers reached
`healthy`; the client SPA and its SPA-fallback routing both returned 200;
a real `POST /api/auth/login` through the public client origin correctly
reached the server and returned its genuine `AUTHENTICATION_ERROR`
response, proving the full browser → nginx → server chain; `docker port`
confirmed zero host-published ports for `postgres`, `redis`, and `server`
— only the client's one port is public.

### The `name:` incident (why both compose files pin an explicit project name)

While first verifying this stack, running `docker compose -f
docker-compose.prod.yml up -d` from the repository root — without an
explicit project name — caused Compose to resolve to the *same default
project name* (the directory name) as the plain `docker compose up -d`
already used for the dev stack. Compose treats same-named services across
files sharing a project as *the same managed resource*: it recreated the
dev `sentinelx-postgres`/`sentinelx-redis` containers to match the prod
file's config. The named data volume survived (Compose does not delete
volumes on container recreation) and was successfully reattached with no
data loss, but the running containers themselves were destroyed. Both
compose files now pin an explicit, distinct `name:` (`sentinelx-dev` /
`sentinelx-prod`) specifically so this cannot happen again, including to
someone running these files for the first time without knowing this
history.

### Hardening notes carried over from before this remediation

- **`sameSite=strict` on the refresh cookie assumes frontend and backend
  are same-site.** The production topology above satisfies this by
  construction (nginx proxies same-origin); a deployment that instead
  splits frontend/backend across genuinely different domains would need
  the CSRF redesign documented in architecture.md's "CSRF analysis"
  first.
- `NODE_ENV=production` (set by `docker-compose.prod.yml`) is what makes
  `secure: true` correctly apply to the refresh cookie.
- `trust proxy` still needs configuring for a *further* reverse proxy
  placed in front of this stack (e.g. a cloud load balancer terminating
  TLS before nginx) — nginx itself here is not yet adding `X-Forwarded-*`
  handling on the server's `trust proxy` setting, only passing the headers
  through (see `client/nginx.conf`'s `proxy_set_header` lines).

## Part 2 — Cloud deployment preparation (NOT deployed)

**Nothing below has been deployed anywhere.** This section documents what
the codebase is already compatible with, and what setup steps a real
cloud deployment would still need — explicitly labeled *readiness*, not
completion.

### Frontend hosting — ready

The frontend is a static Vite build (`client/npm run build` → `dist/`)
with zero server-side rendering requirement — it is deployment-ready for
any static host (Vercel, Netlify, Cloudflare Pages, an S3+CDN
combination, etc.) with no code changes. The only configuration a real
deployment needs to set is `VITE_API_URL` (a build-time env var) pointing
at wherever the backend ends up, and that host's own SPA fallback-routing
rule (every path must serve `index.html` so React Router's client-side
routing works on a hard refresh/direct link).

### Backend hosting — ready

The Express API is a standard Node.js process reading configuration from
environment variables, with no filesystem state of its own (all state is
Postgres/Redis) — compatible with any container-hosting platform (a
managed container service, a VM, a PaaS with Docker support) via the
production multi-stage `server/Dockerfile` (see Part 1B above, built and
live-verified). `GET /health/live` and `GET /health/ready` are already
correctly shaped for a platform's liveness/readiness probe configuration,
and `docker-compose.prod.yml`'s healthcheck already uses the latter.

### Managed PostgreSQL — ready

`DATABASE_URL` is a standard PostgreSQL connection string; the schema and
all 8 migrations apply cleanly via `prisma migrate deploy` against any
PostgreSQL 16-compatible service (a managed provider's hosted Postgres,
for instance) — this was implicitly proven by Phase 11's local Docker
Postgres, since nothing in the schema or migrations is Docker-specific.
A managed provider adds automated backups, point-in-time recovery, and
failover, none of which this project's local setup provides on its own
(see "Backups" above).

### Managed Redis — ready

`REDIS_URL` is a standard Redis connection string; nothing in this
codebase's Redis usage (rate-limit counters, lockout counters, BullMQ)
depends on anything Docker-specific. A managed Redis service would need
`REDIS_MAX_RETRIES_PER_REQUEST`/`REDIS_CONNECT_TIMEOUT_MS` tuned for its
real network latency, and BullMQ's `maxRetriesPerRequest: null`
requirement (already set in `jobs/connection.ts`, required by BullMQ
itself) preserved.

### What actual cloud deployment would still require (not yet done)

- A real domain + TLS termination in front of the client (nginx today
  terminates plain HTTP only — a cloud deployment typically adds this at
  a load balancer/CDN layer in front rather than in nginx itself, but
  either is a real gap versus what exists today).
- A decision on frontend/backend domain topology (same registrable
  domain, given the current `sameSite=strict` cookie design — see above).
- Real secret values injected via the platform's secret storage, not
  `.env.example`'s placeholders.
- `CORS_ORIGIN`/`CLIENT_URL` updated to the real production frontend
  origin.
- A backup/retention policy for the managed Postgres instance.
- Basic uptime/log monitoring pointed at `/health/ready` and the
  structured JSON logs.

None of this has been attempted or claimed as done — it's listed here so
the gap between "runs correctly in Docker Compose" and "deployed to the
internet" is explicit rather than implied.
