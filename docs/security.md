# SentinelX Security Controls

What's actually implemented, and where. For threat-by-threat reasoning
(attack surface → mitigation → residual risk), see
[threat-model.md](threat-model.md); this document is the controls
*reference* — what exists, in which file, verified how.

## Secrets & configuration

- All configuration is read through `server/src/config/env.ts`, a Zod
  schema over `process.env` — an invalid/missing required variable fails
  fast at startup rather than running with an undefined value.
- `.env` is gitignored (`.gitignore` line 2); `.env.example` contains only
  placeholder values, each clearly named as such
  (`changeme_use_a_strong_local_password`,
  `replace_with_a_random_64_char_hex_string`) with a generation command
  (`openssl rand -hex 32`) in its own comment. Grepped the full repository
  for hardcoded secret-shaped strings (API keys, passwords, tokens) — none
  found outside `.env.example`'s own placeholders and test fixtures.
- Production secrets are expected to come from the deployment
  environment/a secret manager, never a committed file — see
  [deployment.md](deployment.md).
- The frontend build only ever receives `VITE_`-prefixed variables (Vite's
  own enforced boundary) — `VITE_API_URL` is the only one defined, and it
  is a public URL, not a secret. No backend secret (JWT signing keys,
  database credentials, Redis URL) is reachable from client code by
  construction, not just by convention.

## Authentication & tokens

See [authentication.md-equivalent coverage in architecture.md](architecture.md#auth--authorization)
for the full design. Summary of what's implemented:

- Argon2id password hashing (OWASP-recommended memory-hard KDF).
- Access JWT (15 min default TTL) returned in the response body only,
  held in memory on the client (confirmed live in Phase 11:
  `localStorage`/`sessionStorage`/`IndexedDB` contain zero tokens after a
  real authenticated session — only two unrelated UI-preference keys).
- Refresh JWT (7 day default TTL), `httpOnly` + `sameSite=strict` cookie,
  path scoped to `/api/auth` (see architecture.md's Phase 11 note for why
  this is `/api/auth` and not the narrower `/api/auth/refresh` it
  originally was). Hashed (SHA-256) before storage — the raw token is
  never persisted.
- Rotation-with-reuse-detection: single-use refresh tokens; presenting an
  already-rotated one revokes its entire chain. Live-verified against a
  real database in Phase 11.
- Redis-backed account lockout and auth rate limiting (separate IP- and
  email-keyed limiters for login; a separate limiter for register and for
  refresh). Live-verified with real Redis counters and TTLs.

**Demo seed accounts**: `server/prisma/seed.ts` creates
`admin@`/`analyst@`/`viewer@sentinelx.local` for local evaluation
(passwords overridable via `SEED_*_PASSWORD`; production-guarded).
Default demo credentials are known from the source — change or delete
these accounts before any real deployment. There is no MFA, email
verification, or password reset in the current build.

## Network-facing hardening (`server/src/app.ts`)

- `helmet()` — CSP, HSTS, `X-Content-Type-Options`, `X-Frame-Options`, and
  more, confirmed present on live responses in Phase 11. `/api/docs`
  (Swagger UI) gets a narrowly scoped CSP override (`'unsafe-inline'` for
  its own bundled script/style only) rather than relaxing the global
  policy.
- `x-powered-by` disabled.
- `cors({ origin: config.cors.origin, credentials: true })` — a single
  explicit origin from configuration, never a wildcard. Live-verified in
  Phase 11: a request from an unexpected origin is genuinely rejected by
  the browser's own CORS enforcement, not just documented as configured.
- `compression()`.
- `hpp()` — HTTP parameter-pollution protection.
- `express.json({ limit: '100kb' })` — every request body is capped at
  100kb before any route handler sees it, independent of any
  field-specific validation.
- Every input-validation schema (Zod) uses `.strict()` mode: unknown
  fields are a 400, not silently dropped or silently accepted.

## Data access

- 100% of database access goes through Prisma's parameterized query
  builder. The one raw-SQL call site (`dashboard.repository.ts`'s
  `date_trunc` time-bucketing) uses Prisma's tagged-template
  `$queryRaw` form, which parameterizes interpolated values — not string
  concatenation. No other raw SQL exists anywhere in the codebase
  (grepped).
- RBAC is enforced server-side, at the route layer (`requireRole`) —
  never assumed from what the frontend chooses to render.
  `client/src/lib/auth/permissions.ts` is explicitly documented in its
  own code comments as a UX convenience, mirroring the backend matrix for
  the sole purpose of not showing a control that would just 403 — the
  backend re-checks unconditionally regardless of what the UI renders.
  Live-verified in Phase 11 by calling every RBAC-sensitive endpoint
  directly (not through the UI) as each of ADMIN/ANALYST/VIEWER/anonymous.

## Frontend

- Zero uses of `dangerouslySetInnerHTML` (grepped).
- No `eval`, no dynamic `Function()` construction, no `child_process`
  usage anywhere in `client/src` or `server/src` (grepped; the one
  `.exec()` match in `loginProtection.service.ts` is ioredis's own
  `multi().exec()` pipeline-execution method, unrelated to OS command
  execution).
- No token, secret, or credential is ever passed to `console.log` (or any
  logger) — grepped across both frontend and backend source.

## Dependency posture

Current `npm audit` (root, covers both workspaces): **3 known
vulnerabilities (all high) — one root cause (`deepmerge-ts`), entirely in
devDependency/build-tooling packages, zero in production runtime
dependencies.**

The `@vitest/mocker` moderate finding (2 of the original 5) was fixed
during remediation by upgrading `vitest` `^3.x` → `^4.1.11` — a real,
verified upgrade (both test suites re-run green afterward: 786/786
server, 63/63 client — see [testing.md](testing.md)), not a suppression.
`vitest@4.1.11` is the exact first patch release containing the fix
(the vulnerable range was `>=2.1.0 <4.1.11`); this was chosen over the
`vitest@5` major bump `npm audit fix --force` suggested because it fully
resolves the finding with a much smaller diff.

| Package | Severity | Path | Runtime or dev? |
|---|---|---|---|
| `prisma` (CLI) → `@prisma/config` → `deepmerge-ts` | high | direct devDependency | **dev-only** — schema/migration CLI, never bundled or deployed |

Confirmed by inspecting `server/package.json` directly, and by inspecting
`@prisma/client`'s own installed `package.json` (`dependencies: {}` —
literally none): the actual runtime ORM library the deployed server
imports is a separate package under `dependencies`, unaffected — the
vulnerable package is `prisma`, the CLI, listed separately under
`devDependencies`, reachable only via `prisma` → `@prisma/config` →
`deepmerge-ts`.

**No safe fix currently exists upstream** — verified directly, not
assumed: `npm view @prisma/config@7.10.0 dependencies` (the latest
*stable*, non-prerelease release available at remediation time) still
resolves `deepmerge-ts: 7.1.5`, inside the vulnerable `<8.0.0` range.
`npm audit fix --force`'s suggested "fix" (`prisma@6.12.0`) is a
*downgrade* to a version that predates `@prisma/config` depending on
`deepmerge-ts` at all — not a genuine fix, just a different version that
happens not to hit this path, at the cost of losing 7+ minor versions of
real fixes. Declined for that reason, and because `deepmerge-ts`'s
advisory (stack exhaustion merging recursive object graphs) describes a
DoS triggered by attacker-controlled input to a merge call — `@prisma/
config` only ever merges the local, developer-controlled Prisma config
file with CLI defaults at `prisma generate`/`migrate` invocation time,
never anything reachable from a request. Tracked for a future `npm
audit` re-check, not silently ignored.

## Docker / infrastructure

- PostgreSQL and Redis are not exposed with any credential baked into an
  image — both read `POSTGRES_PASSWORD`/connection details from
  environment variables at container start, backed by `.env` (gitignored,
  confirmed via `git check-ignore`). No `COPY`ed secret file, in dev or
  production.
- **Local dev** (`docker-compose.yml`) binds both services' ports to the
  host (`${POSTGRES_PORT}:5432`, `${REDIS_PORT}:6379`) for direct
  developer access — intentional and fine for a single-developer local
  stack.
- **Production** (`docker-compose.prod.yml`) does not publish Postgres or
  Redis to the host at all — confirmed live with `docker port
  sentinelx-postgres-prod` / `sentinelx-redis-prod`, both returning
  nothing. Only the `client` (nginx) container publishes a port; `server`
  is reachable only from `client`, over the internal Docker network, via
  nginx's `/api/` reverse-proxy — so `server` isn't directly reachable
  from the host either. Matches the architecture: `Internet -> client ->
  server -> postgres/redis`, each layer reachable only from the one
  before it.
- Both `server/Dockerfile` and `client/Dockerfile` are now production
  multi-stage builds: compiled JS / static assets only in the final
  layer, no `tsx`/dev watcher/devDependencies, `server`'s runtime stage
  runs as a non-root user (confirmed live: `docker exec sentinelx-server-
  prod whoami` → `sentinelx`). See [deployment.md](deployment.md)'s "Part
  1B" for the full build/verification writeup.

## Security-relevant test coverage

Backend and frontend test suites include dedicated security-behavior
tests (not just happy-path coverage): RBAC denial per role and per
endpoint, JWT tampering rejection, refresh-token reuse detection,
`.strict()` schema rejection of injected fields (e.g. an attempted `role`
in a register body), rate-limit triggering, and a response/log
audit-safety sweep (`tests/integration/errorHandler.test.ts`'s "never
leaks its raw message" test, `auth.routes.test.ts`'s "never includes an
Authorization or Set-Cookie-derived value inside a JSON error body"). See
[testing.md](testing.md) for the full breakdown.

## Final security audit (Phase 12)

A repository-wide pass covering hardcoded secrets, JWT/cookie/CORS/Helmet/
CSP configuration, rate limiting, input validation, SQL injection surface,
Prisma usage, XSS surface, dangerous HTML, browser storage, authorization/
IDOR, audit-log metadata, error-message leakage, dependency vulnerabilities,
and Docker configuration found:

- **CRITICAL**: none.
- **HIGH**: none.
- **MEDIUM**: none found in application code. (The one remaining
  devDependency vulnerability above is tooling-only, with no production
  exposure — tracked, not ignored, but not scored as an application-security
  finding.)
- **LOW**: PostgreSQL/Redis ports are published to the host in local
  Docker Compose — correct for local development, but must not carry
  over unchanged to a production network topology (documented in
  deployment.md, not yet a real deployment to misconfigure).
- **INFORMATIONAL**: both `server/Dockerfile` and `client/Dockerfile` are
  development-mode images; a production deployment needs the multi-stage
  builds described in deployment.md before going live.

No finding required a code change beyond what Phase 11 had already fixed
(the four defects documented in architecture.md's "Phase 11 — Live
Infrastructure Verification").
