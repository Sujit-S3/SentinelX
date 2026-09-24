# SentinelX Frontend Architecture

Built in Phases 9–10 against the backend contract documented in
[api.md](api.md)/[architecture.md](architecture.md) as source of truth,
then live-verified against the real running backend in Phase 11. For
folder-by-folder structure and "how do I add X," see
[development.md](development.md) — this document covers the architectural
decisions and why they're shaped the way they are.

## Technology stack

React 19, TypeScript, Vite 8, Tailwind CSS v4 (CSS-first `@theme` tokens,
no `tailwind.config.js`), React Router v7 (data router), TanStack Query
v5, Axios, Recharts v2, Zod (client-side validation mirroring backend
schemas), Framer Motion (micro-interactions), `cmdk` (the command
palette). Tests: Vitest + Testing Library + jsdom.

## Authentication architecture

The frontend implements the backend's actual auth model exactly, never a
simplified approximation:

- **Access token**: held in memory only (`lib/auth/tokenStore.ts`, a
  module-level variable, not React state and not any browser storage
  API). Attached as `Authorization: Bearer <token>` by an axios request
  interceptor (`lib/api/client.ts`). Lost on every hard page reload, by
  design — recovered via session restoration (below).
- **Refresh token**: never touched by any frontend code — it exists only
  as an `httpOnly` cookie the browser manages entirely on its own.
  `document.cookie` cannot see it; live-verified in Phase 11.
- **Session restoration**: on every app mount, `AuthContext` calls
  `POST /api/auth/refresh` (no body — relying entirely on the cookie the
  browser attaches automatically) to exchange the httpOnly cookie for a
  fresh access token, then fetches the current user. A 401 here just
  means "no valid session," not an error to surface. This exact flow was
  broken end-to-end from Phase 9 through the start of Phase 11 (see
  architecture.md's "Phase 11 — Live Infrastructure Verification",
  defect #3) — it always appeared to work in every mocked test because
  the mock never modeled axios's real body-serialization behavior.
- **Refresh-on-401 with a mutex**: the axios response interceptor
  refreshes and retries a request that failed with 401, but a shared
  in-flight `refreshPromise` ensures several requests failing at once
  (e.g. a dashboard page firing five queries right as the token expires)
  trigger exactly one real refresh call, not a storm of them
  (`client.test.ts`'s "a refresh storm" test asserts this directly). A
  request that still 401s *after* being retried once does not refresh
  again — it logs the session out, avoiding an infinite loop.
- **RBAC is UX-only on the frontend, explicitly documented as such**
  (`lib/auth/permissions.ts`, `lib/domain/stateMachines.ts`) — these
  exist purely to avoid rendering a control that would just 403 from the
  backend. The backend re-validates every authorization decision
  unconditionally; nothing on the frontend is ever trusted as the actual
  boundary. Live-verified in Phase 11 by calling privileged endpoints
  directly, bypassing the UI entirely, and confirming the backend still
  enforces the same matrix.

## Data layer — TanStack Query

- `lib/query/queryKeys.ts` — one centralized key factory, so a query and
  its own invalidation calls (and any other feature that needs to
  invalidate it) never drift into different key shapes.
- `lib/query/queryClient.ts` — global defaults: 30s `staleTime`, no retry
  on 4xx responses (retrying a 403 or a validation error never helps),
  `refetchOnWindowFocus: true` globally (disabled in test `QueryClient`s
  for determinism).
- **Deliberate, non-uniform polling** — only the dashboard's summary and
  timeline queries poll (every 60s, only while their tab is visible);
  every other query is manual-refresh/user-triggered only. This was a
  conscious choice against blindly polling every endpoint, documented
  inline at the two call sites that do poll.
- Every data-bound page routes through one shared `<QueryState>` wrapper
  enforcing explicit loading/error/empty/success handling — there is no
  code path that renders a blank screen while data is missing, and no
  empty state that fabricates placeholder content instead of an honest
  "nothing here" message.

## Design system

Centralized design tokens (`client/src/index.css`, Tailwind v4's
`@theme` mechanism) — colors, spacing, radius, shadows, typography, and
motion durations are never scattered as arbitrary values through
components. Two full themes (light and dark), switchable at runtime via
`lib/theme/ThemeProvider.tsx` (a `.dark` class on `<html>`, not the OS
media query, so the in-app toggle is independent of system preference),
persisted as a UI-preference-only `localStorage` key (explicitly *not* the
same trust boundary as the auth-token rule above — a theme preference
carries none of the XSS-token-theft risk persisting an auth token would).

**Color language**: emerald as the sole primary/brand hue; teal and
purple as analytics accents; a fixed amber → orange → crimson severity
ladder (LOW → MEDIUM → HIGH → CRITICAL, never reordered, never
color-only — every severity/status indicator also carries a text label
and, for severity specifically, a distinct icon shape, so meaning
survives grayscale or colorblind viewing). No blue anywhere in the
palette — verified by a repository-wide grep audit at the end of every
phase that touched the UI (Phase 10, Phase 11, Phase 12), consistently
finding zero actual blue values.

**Typography**: Space Grotesk for headings/KPI numbers, Inter for body
text, tabular numbers throughout tables and metric displays.

## Routing & code splitting

`routes/router.tsx` uses React Router's data router (`createBrowserRouter`).
Every major page behind the authenticated shell (`Dashboard`, `Events`,
`Alerts`, `Incidents`, `AuditLogs`, `Users`, `Settings`, `Support`, and
each resource's detail page) is wrapped in `React.lazy` + a shared
`Suspense` fallback — genuine route-level code splitting, not a single
monolithic bundle. Auth pages (`Login`/`Register`) and the app shell
itself stay eagerly bundled since they're needed immediately regardless.
Verified via production build output: ~12 separate per-page chunks
(0.3–12KB each) instead of Phase 9's original single ~1.15MB bundle — see
the Performance section of the Phase 12 report for the current bundle
breakdown and the one open observation about the main chunk's size.

`ProtectedRoute` gates the entire authenticated app on
`status !== 'unauthenticated'`; `RoleRoute` further gates ADMIN-only pages
(Audit Logs, Users) — both are the UX layer described above, not the
authorization boundary.

## Responsive design

One application, adaptive layouts — never two separate codebases for
desktop and mobile. Mobile gets dedicated UX (a slide-over drawer for
navigation with focus-trapping and Escape-to-close, tables that keep a
sticky identifying first column while scrolling horizontally rather than
either overflowing the page or being replaced with a different
component, touch targets sized for fingers rather than just cursors) —
verified live in Phase 11 at 375px/768px/desktop widths, in both themes,
confirming zero unintended horizontal page overflow (`document.
documentElement.scrollWidth` checked directly, not just eyeballed) and a
working mobile navigation drawer against the real, authenticated
application. See the Phase 12 report for exactly what breadth of
viewport/page/theme combinations were checked versus what remains a
representative sample rather than an exhaustive matrix.

## Accessibility

Keyboard navigation and focus-visible states throughout; semantic HTML
(the shared `DataTable` component keeps native `<tr>` table semantics for
clickable rows — `tabIndex` + Enter/Space handling, never an ARIA `role`
override that would break screen-reader table navigation, and its
scrollable wrapper is itself keyboard-focusable); form labels on every
input; a roving-tablist pattern for the `Tabs` component (Incident
Detail's Overview/Related Alerts/Investigation Notes/Audit Log); severity
and status are never color-only signals (see "Design system" above);
decorative charts (`SeverityChart`'s donut, `Sparkline`) are `inert`/
`aria-hidden` since their data is always restated as real text nearby,
while charts with no such text equivalent (`TrendsChart`) get a real
`role="img"` summary label instead.

**Verified live with axe-core, not just asserted from source** — all 9
authenticated routes plus login/register, both themes, representative
mobile-width and keyboard-interaction checks, zero violations after
fixing 4 genuine issues found in the process. Full methodology, the exact
violations, and their fixes are in
[testing.md](testing.md)'s "Accessibility verification (axe-core, live)".

## Testing

See [testing.md](testing.md) for the full breakdown of what's covered.
The short version: every test renders real components against
Testing-Library queries and asserts real output (text, roles, attributes)
— never a bare `expect(mockFn).toHaveBeenCalled()` standing in for actual
behavior verification.
