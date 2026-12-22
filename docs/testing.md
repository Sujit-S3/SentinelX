# SentinelX Testing

## Current baseline

| Suite | Count | Command |
|---|---|---|
| Backend | **808 / 808** passing (57 files) | `npm test -w server` |
| Frontend | **83 / 83** passing (11 files, incl. 20 axe-core a11y checks) | `npm test -w client` |

Both pass with zero regressions (typecheck, lint, and both builds also
pass). Counts above are the current verified baseline; the Phase 11
live-infrastructure run referenced below was against the then-current
779/60 suites. Neither suite requires
Docker/live Postgres/live Redis to run (see "Why the suites don't need
live infrastructure" below) — both were also independently re-run *with*
real Docker Postgres/Redis/BullMQ running in the background during Phase
11 and produced identical results, confirming the mocked suites and the
live system agree.

## Backend (`server/tests/`)

- **`unit/`** — one file per module under test, mocking its direct
  dependencies (repository layer, Redis client, BullMQ) so each test
  exercises exactly the logic in that module. Covers: detectors
  (brute-force, suspicious login, impossible travel, IP/domain
  reputation, anomaly), the severity classifier, the detection dispatcher
  (retry/backoff math, the "never forwards the internal `permanent` flag"
  regression from Phase 11), the detection queue (the "never uses a colon
  in the job id" regression from Phase 11), token/cookie utilities, config
  parsing, login-protection (sliding-window Redis counters), normalize
  helpers, request logging, and more.
- **`integration/`** — spins up the real Express `app` (via `createApp()`)
  and drives it with `supertest`, mocking only the repository/Redis
  boundary (never the routing/middleware/controller/service layers) —
  these test real HTTP behavior: status codes, headers, response shapes,
  RBAC enforcement, rate-limit triggering, error-contract consistency.
  `auth.routes.test.ts` is the largest of these (34 tests): registration,
  login (success/failure/inactive/locked), `/me`, refresh (rotation,
  expiry, reuse detection, garbage-cookie rejection), logout (including
  the Phase 11 regression test using a real path-aware `supertest.agent`
  cookie jar instead of a manually-injected header), and the full RBAC
  matrix for `/api/users`.
- **`errorHandler.test.ts`** — HTTP-triggered tests through a minimal
  real Express app exercising the actual error-handling middleware (not
  mocked), plus direct unit calls for the Prisma-error-code mapping. Two
  Phase 11 regression tests: a bare JSON `null` body maps to
  `400 INVALID_REQUEST_BODY` (not `500`), and an unrelated `SyntaxError`
  with no `.status` still correctly falls through to the generic `500`
  (guarding against the fix being too broad).
- **`health.test.ts`** — `/health`, `/health/live`, `/health/ready`
  against the real health-check controller. Phase 11 rewrote the
  `/health/ready` tests to use `vi.spyOn` on `checkDatabaseHealth`/
  `checkRedisHealth` and force each combination of up/down deterministically,
  replacing an earlier version that relied on Docker genuinely being
  absent from the test environment — which silently became the wrong
  assumption the moment Phase 11 made Docker available. See
  architecture.md's Phase 11 section.

### Why the suites don't need live infrastructure

Every test that touches Postgres or Redis does so through a mocked
repository/client boundary (`vi.mock(...)`), *except* the handful of
tests (`health.test.ts`, formerly) that deliberately test the real
unreachable/reachable behavior — and those now force that state with
spies rather than depending on ambient environment truth. This is a
deliberate design carried through every phase, not a shortcut adopted
because Docker wasn't available: it keeps the suite fast, deterministic,
and runnable in any CI environment without provisioning database/queue
services — verified explicitly in Phase 11 by running the exact same
779/60 suites with real Docker infrastructure running alongside them and
getting the identical result.

## Frontend (`client/src/**/*.test.{ts,tsx}`)

Co-located with the source they test. Uses Vitest + Testing Library +
`user-event` + jsdom. Meaningful behavioral tests, not mock-call-only
assertions:

- `lib/api/client.test.ts` — the request/response interceptors: Bearer
  header injection, the refresh-mutex (concurrent 401s trigger exactly
  one network refresh call), retry-once-then-logout, and the Phase 11
  regression asserting the refresh call sends `undefined` (not `null`)
  as its body.
- `lib/auth/AuthContext.test.tsx`, `permissions.test.ts` — session
  restoration, login/logout state transitions, the UX-only permission
  matrix.
- `routes/ProtectedRoute.test.tsx`, `RoleRoute.test.tsx` — auth/role
  route guards.
- `layouts/AppShell.test.tsx` — role-aware nav visibility, sidebar
  collapse accessibility, mobile drawer open/navigate/close, command
  palette opening.
- `pages/LoginPage.test.tsx`, `DashboardPage.test.tsx`,
  `AlertDetailPage.test.tsx` — form validation, real API-shaped data
  rendering (never fabricated), empty/error/loading states, role-gated
  action visibility tied to the actual backend state machine.
- `src/test/a11y.test.tsx` — automated axe-core audit: 10 pages x light/dark
  theme = 20 checks, zero violations allowed (this is part of the 83-test
  client suite, in addition to the live axe pass documented below).
- `components/ErrorState.test.tsx` — every HTTP status code's safe,
  user-facing message; confirms no stack trace or internal detail is ever
  rendered.

## Live Phase 11 QA (not a repeatable automated suite — a one-time,
## documented, manual-and-scripted verification pass)

Phase 11 ran the real application against real Docker Postgres/Redis/
BullMQ and a real browser, exercising paths no mock can fully stand in
for: real BullMQ queue/job-name validation, real cookie path-scoping via
a browser's own cookie jar, a real `express.json()` body-parser's strict
mode. It is documented in full in architecture.md's "Phase 11 — Live
Infrastructure Verification" and is not re-run on every commit — it
found four real defects, each of which now has a permanent, automated
regression test in one of the suites above, so the specific failure modes
found *are* now covered by the fast, repeatable suite even though the
full live-infrastructure exercise itself is not part of routine CI.

## What Phase 11's new tests protect against, specifically

| Regression test | Protects against |
|---|---|
| `detectionQueue.test.ts` — "contains no colon" / "never uses a colon in the job id" | A queue or job name reintroducing a colon, which crashes real BullMQ construction (invisible to the mocked `Queue`/`Worker` these tests would otherwise use) |
| `detectionDispatcher.test.ts` — "never forwards its internal 'permanent' flag" (×2, fast-path and stale-reclaim) | `computeFailureOutcome`'s internal-only field leaking into a real Prisma `update()` call and throwing `Unknown argument` |
| `auth.routes.test.ts` — the `request.agent(app)` logout test | The refresh cookie's `path` silently narrowing again and breaking real logout revocation, which a manually-injected `Cookie` header (the test's old approach) can never catch |
| `errorHandler.test.ts` — the `null`-body / SyntaxError tests | A malformed request body being mapped to a misleading `500` instead of `400` |
| `client.test.ts` — the `undefined`-not-`null` assertion | The exact frontend mistake (`axios.post(url, null, ...)`) that broke session restoration on every hard reload |

## Running the suites

```bash
npm test              # both workspaces, root
npm run test:server    # backend only
npm run test:client     # frontend only
npm run typecheck        # both workspaces
npm run lint               # whole repo (root ESLint flat config covers both)
npm run build                # both workspaces
```

## Security-specific test coverage

See [security.md](security.md)'s "Security-relevant test coverage"
section — RBAC denial, JWT tampering, `.strict()` schema injection
rejection, rate-limit triggering, and response/log leak-safety are all
covered by dedicated tests, not incidentally by happy-path tests.

## Accessibility verification (axe-core, live)

Run during remediation against the real running application — not source
inspection, not a claim without tooling. `axe-core` (industry-standard,
the same engine Lighthouse's accessibility audit and many browser
DevTools accessibility panels use) was installed as a client
devDependency and injected into the live Vite dev server via the browser
automation environment already used throughout this project's QA passes,
then run with `axe.run()` against the actual rendered DOM.

**Coverage**: all 9 required authenticated routes (`/dashboard`,
`/events`, `/alerts`, `/incidents`, `/audit-logs`, `/users`, `/settings`,
`/support`, plus `/login`/`/register`) — each in **both** light and dark
theme, confirmed via a real theme-toggle/localStorage state on a fresh
page load (not a partial in-place DOM hack, which was tried once, produced
a false-positive contrast finding, and was explicitly ruled out — see
below). `/login` and `/dashboard` additionally verified at mobile width
(390×844), including the mobile navigation drawer's dialog semantics,
keyboard focus trap (12 Tab presses confirmed cycling within the dialog,
never escaping to background content), Escape-to-close, and focus
restoration to the trigger button on close.

**Genuine violations found and fixed** (4 distinct issues, all re-scanned
to zero afterward):

| Violation (axe rule) | Where | Root cause | Fix |
|---|---|---|---|
| `svg-img-alt` (serious) | Dashboard severity donut chart | Recharts auto-generates a `role="img"` + name per pie segment (e.g. "MEDIUM") with no real alt text, and the same data is already stated in the adjacent text legend | `inert` on the chart's wrapper (not just `aria-hidden` — that alone left a still-focusable-but-unannounced Recharts tooltip trigger behind, itself a second axe violation caught on re-scan) |
| `scrollable-region-focusable` (serious) | Any `DataTable` wide enough to overflow (first reproduced on Audit Logs; the fix lives in the one shared component, not per page) | The horizontally-scrollable table wrapper had no `tabindex`, so a keyboard-only user could never reach or scroll it | `tabIndex={0}` + `role="region"` + `aria-label` on `DataTable`'s scroll wrapper |
| `color-contrast` (serious) | "High" severity badge, **light mode only** | `--ui-high: #b1500f` on `--ui-high-soft` measured 4.41:1 — just under WCAG AA's 4.5:1 for normal text | Darkened to `#8f3f0c`, re-measured via axe (not estimated) to confirm it clears the threshold with margin |
| `landmark-one-main` / `page-has-heading-one` / `region` | Login & Register pages | `AuthLayout` wrapped everything in a plain `<div>` (no `<main>`), the decorative side panel's real text content (`AuthVisual`'s headline/description) sat in no landmark at all, and both pages used `<h2>` for their primary heading | `<main>` around the form column, `<aside>` around the visual column, `<h2>` → `<h1>` on both pages |

**A methodology note, in the interest of not overclaiming**: the very
first light-mode pass forced `.dark` off via direct `classList`/
`localStorage` manipulation rather than the real theme toggle, and
reported 23 contrast violations including the 24h/7d/30d range buttons at
a 1.68:1 ratio — using literally the *dark-mode* text color, which is
impossible if the page had actually re-rendered in light mode through
React. Re-run via a real page load with the theme genuinely persisted
(`localStorage` read by the app's own `ThemeProvider` on mount, not
patched in afterward), that finding disappeared entirely and only the
"High" badge — a real, CSS-token-level issue reproducible independent of
test method — remained. Documented rather than silently discarded,
because it's a concrete illustration of why this pass insisted on driving
the real UI instead of only asserting computed state.

**What automated scanning does not cover** (the honest boundary, not
claimed as tested): fully manual screen-reader testing (VoiceOver/NVMR/
JAWS) was not performed — axe-core catches a substantial, well-documented
subset of WCAG success criteria (structural/ARIA/contrast/focus-order
issues) but not every possible screen-reader experience problem. Keyboard
navigation and the mobile drawer's focus trap specifically *were* verified
through real key events, not just static analysis (see above) — that
distinction matters and is preserved here rather than folded into a single
"accessibility: pass" claim.

**Result**: zero axe-core violations (any impact level) across the full
tested matrix as of this writing. Re-run any time with the same method:
`npm install --save-dev axe-core -w client`, inject the built bundle into
a live page (see the git history of this remediation for the exact
temporary-file approach used — deliberately not left in the repo, since a
580KB testing bundle has no reason to ship in `client/public/` or be
linted as source), `await axe.run()`.
