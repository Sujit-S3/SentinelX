# SentinelX Development Guide

Day-to-day conventions for working on this codebase. For how to actually
run the stack (Docker, migrations, env vars), see
[deployment.md](deployment.md) — this document assumes that's already
working and focuses on how the code itself is organized and extended.

## Repository layout

```
SentinelX/
├── server/            npm workspace — Express API
│   ├── src/
│   │   ├── config/       Zod-validated env parsing — the only place process.env is read
│   │   ├── controllers/   thin HTTP-shape adapters — no business logic
│   │   ├── services/       business logic, one file per domain concept
│   │   ├── repositories/    the only files that import the Prisma client
│   │   ├── validators/       Zod request schemas (source of truth for OpenAPI too)
│   │   ├── middleware/        requireAuth, requireRole, rateLimiter, errorHandler, validate
│   │   ├── routes/              wiring: path -> middleware chain -> controller
│   │   ├── detection/             detector registry/orchestrator + individual detectors
│   │   ├── jobs/                   BullMQ queue/worker/dispatcher
│   │   ├── integrations/            threat-intel provider interfaces + mock implementations
│   │   ├── openapi/                  the zod-to-openapi registry
│   │   ├── utils/, types/
│   │   ├── app.ts                    Express app wiring only
│   │   └── server.ts                  process lifecycle, startup/shutdown sequencing
│   ├── prisma/                          schema.prisma, migrations/
│   └── tests/{unit,integration}/
├── client/             npm workspace — React SPA
│   └── src/
│       ├── pages/          route-level components, one per URL
│       ├── layouts/         AppShell, AuthLayout
│       ├── features/         one folder per domain (dashboard/events/alerts/incidents/audit/users), each with hooks.ts (TanStack Query) + any feature-specific components
│       ├── components/        shared, feature-agnostic UI primitives
│       ├── lib/
│       │   ├── api/              axios client + typed per-resource endpoint functions
│       │   ├── auth/              token store, AuthContext, permissions (UX-only mirror of backend RBAC)
│       │   ├── query/              queryClient + queryKeys factory
│       │   └── theme/               ThemeProvider (light/dark)
│       ├── routes/            ProtectedRoute/RoleRoute guards + router.tsx (React.lazy per page)
│       └── types/api.ts        hand-mirrored backend DTOs — the frontend's source of truth for shapes
├── docs/               this documentation set
└── docker-compose.yml   PostgreSQL + Redis (local dev)
```

## Conventions

- **Validation lives in `validators/`, once, reused for both request
  parsing and OpenAPI generation** — never hand-write a second schema
  describing the same shape. If a request shape needs to change, change
  the Zod schema; the generated docs follow automatically.
- **Controllers stay thin.** A controller reads the validated
  request, calls exactly one service function, and shapes the HTTP
  response. Business logic (state machines, authorization decisions
  beyond role-gating, detection logic) lives in `services/`.
- **Only `repositories/` import the Prisma client.** This is what makes
  the unit-test suite's `vi.mock('../../src/repositories/...')` pattern
  work uniformly, and keeps every Prisma-shape assumption in one place
  per model.
- **RBAC is enforced with `requireRole` middleware at the route
  definition**, not scattered `if (user.role !== ...)` checks inside
  controllers — see any `routes/*.routes.ts` file for the pattern.
- **Frontend RBAC (`lib/auth/permissions.ts`) is UX-only, by explicit
  design and comment** — it exists to avoid rendering a control that
  would just 403, never as the actual authorization boundary. Never add
  a frontend-only check and assume it's suficient; the backend
  re-validates unconditionally.
- **No comments explaining *what* code does** — names should make that
  obvious. A comment is only added for a non-obvious *why*: a hidden
  constraint, a workaround for a specific library bug, a decision that
  would otherwise look arbitrary. This whole codebase follows that rule
  consistently — see almost any file for the pattern (a short comment
  block above a function explaining the reasoning, not a line-by-line
  narration).
- **No fabricated data, ever, in a production code path.** Every number
  the frontend renders comes from a real API call; every backend
  aggregation is a real query. If a UI needs data the backend doesn't
  expose, that's a signal to either add the real endpoint or honestly
  omit the UI element — never a hardcoded placeholder. See the dashboard
  KPI cards (`client/src/features/dashboard/SummaryCards.tsx`) for the
  concrete pattern: only metrics with a genuine per-bucket backend series
  get a sparkline/trend; the rest show a plain value with no invented
  trend line.

## How to add a new detector

1. Add a file under `server/src/detection/detectors/` implementing the
   detector contract (`detection/types.ts`) — a pure-ish function taking
   an event (and whatever repository lookups it needs) and returning one
   of the five documented outcomes (see architecture.md's "Detector
   contract").
2. Register it in `detection/registry.ts`.
3. Add unit tests under `server/tests/unit/` mirroring the existing
   detector test files (mock repository calls, assert the outcome for
   each meaningful input case).
4. If it can produce a new kind of finding, confirm `SeverityClassifier`
   (`detection/severityClassifier.ts`) has a mapping for it, and that
   `AlertService`'s deduplication key makes sense for the new rule.

## How to add a new API endpoint

1. Zod schema in `validators/`.
2. Service function in `services/` (or extend an existing one).
3. Controller function in `controllers/`.
4. Route wiring (with the correct `requireAuth`/`requireRole` chain) in
   `routes/`.
5. Register it in `openapi/registry.ts` so it's documented and covered by
   `tests/integration/apiContract.test.ts` (which asserts every mounted
   route appears in the generated OpenAPI document, and vice versa).
6. Integration test(s) in `tests/integration/` asserting status codes,
   RBAC, and the response shape.

## How to add a new frontend page

1. `pages/YourPage.tsx` — compose from `components/` primitives
   (`Card`, `DataTable`, `QueryState`, `PageHeader`, etc.) rather than
   writing new one-off markup for things those already solve (loading/
   error/empty states, table structure, page headers).
2. If it needs data, add a typed function in
   `lib/api/endpoints/<resource>.ts` and a `useQuery`/`useMutation` hook
   in the relevant `features/<domain>/hooks.ts` — never call `apiClient`
   directly from a page component.
3. Add the route to `routes/router.tsx`, wrapped in `React.lazy` +
   `Suspense` (route-level code splitting is the established pattern —
   see any existing entry) and, if it should be role-restricted, inside a
   `RoleRoute` wrapper.
4. Add it to `AppShell.tsx`'s nav config if it should be reachable from
   the sidebar.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev:server` / `dev:client` | Run each app in watch mode |
| `npm test` / `test:server` / `test:client` | Run test suites |
| `npm run typecheck` | `tsc` (no emit) across both workspaces |
| `npm run lint` | ESLint across the whole repo (one root flat config) |
| `npm run build` | Production build, both workspaces |
| `npm run format` / `format:check` | Prettier |
| `npm run docker:up` / `docker:down` | Start/stop Postgres + Redis |
| `npm run db:seed` | Seed demo users (admin/analyst/viewer `@sentinelx.local`) + 12 sample `LOGIN_FAILURE` events; refuses production unless `SEED_ALLOW_PRODUCTION=true` — change/remove demo credentials before real use |

## Testing philosophy

See [testing.md](testing.md) for the full breakdown. In short: unit tests
mock at the repository/Redis boundary and test one module's logic;
integration tests drive the real Express app with `supertest` and mock
only that same boundary, so real routing/middleware/RBAC/error-handling
behavior is genuinely exercised; frontend tests use Testing Library and
assert real rendered output against real (mocked-at-the-network-layer)
API responses, never a mock-call-count-only assertion. When you find a
real defect (as Phase 11 did, four times), the fix isn't complete until a
regression test exists that would have caught it — see testing.md's table
of what each Phase 11 regression test specifically protects against for
the pattern to follow.

## Before committing

```bash
npm run lint && npm run typecheck && npm test && npm run build
```

All four are required to pass; this is exactly what CI
(`.github/workflows/ci.yml`) runs on every push/PR — see the CI
audit in [testing.md](testing.md) and the Phase 12 report for its current
verified status.
