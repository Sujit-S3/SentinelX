import type { Router } from 'express';
import { describe, expect, it } from 'vitest';
import { generateOpenApiDocument } from '../../src/openapi/registry';
import { alertRouter } from '../../src/routes/alert.routes';
import { auditLogRouter } from '../../src/routes/auditLog.routes';
import { authRouter } from '../../src/routes/auth.routes';
import { dashboardRouter } from '../../src/routes/dashboard.routes';
import { incidentRouter } from '../../src/routes/incident.routes';
import { securityEventRouter } from '../../src/routes/securityEvent.routes';
import { userRouter } from '../../src/routes/user.routes';

interface RouteEntry {
  method: string;
  path: string;
}

interface ExpressLayer {
  route?: { path: string; methods: Record<string, boolean> };
}

/** Walks one router's own layer stack directly — never Express 4's mounted
 *  `app._router.stack`, whose mount-prefix regexps have no clean, stable
 *  way to reverse back into a literal path string. Each router's `.stack`
 *  only contains its own routes with router-relative (unprefixed) paths,
 *  so there's nothing to reverse-engineer here. */
function extractRoutes(router: Router): RouteEntry[] {
  const stack = (router as unknown as { stack: ExpressLayer[] }).stack;
  const routes: RouteEntry[] = [];
  for (const layer of stack) {
    if (!layer.route) continue;
    for (const method of Object.keys(layer.route.methods)) {
      routes.push({ method, path: layer.route.path });
    }
  }
  return routes;
}

function toOpenApiPath(expressPath: string): string {
  return expressPath.replace(/:([^/]+)/g, '{$1}');
}

/**
 * A direct transcription of app.ts's `app.use(prefix, router)` calls —
 * kept in sync by inspection, not derived automatically (Express 4 gives
 * no clean, stable way to recover a mounted router's own prefix from
 * `app._router.stack`). A change to app.ts's mount points requires
 * updating this list too; the two are small and side-by-side enough for
 * that to be a reasonable, auditable manual sync rather than a real
 * maintenance burden. Deliberately excludes healthRouter and docsRouter —
 * see the dedicated test below for why.
 */
const MOUNTED_ROUTERS: { prefix: string; router: Router }[] = [
  { prefix: '/api/auth', router: authRouter },
  { prefix: '/api/users', router: userRouter },
  { prefix: '/api/events', router: securityEventRouter },
  { prefix: '/api/alerts', router: alertRouter },
  { prefix: '/api/incidents', router: incidentRouter },
  { prefix: '/api/audit-logs', router: auditLogRouter },
  { prefix: '/api/dashboard', router: dashboardRouter },
];

describe('API contract: registered routes vs. OpenAPI coverage', () => {
  it('every route on every mounted router appears in the OpenAPI document under the matching method', () => {
    const doc = generateOpenApiDocument();
    const missing: string[] = [];

    for (const { prefix, router } of MOUNTED_ROUTERS) {
      const routes = extractRoutes(router);
      expect(routes.length).toBeGreaterThan(0); // sanity: the walk actually found something

      for (const route of routes) {
        const fullPath = route.path === '/' ? prefix : toOpenApiPath(`${prefix}${route.path}`);
        const pathItem = doc.paths?.[fullPath] as Record<string, unknown> | undefined;
        if (!pathItem || !Object.prototype.hasOwnProperty.call(pathItem, route.method)) {
          missing.push(`${route.method.toUpperCase()} ${fullPath}`);
        }
      }
    }

    expect(missing).toEqual([]);
  });

  it('every OpenAPI path/method corresponds to a route that actually exists (no documentation of endpoints that were removed/renamed)', () => {
    const doc = generateOpenApiDocument();
    const actual = new Set<string>();
    for (const { prefix, router } of MOUNTED_ROUTERS) {
      for (const route of extractRoutes(router)) {
        const fullPath = route.path === '/' ? prefix : toOpenApiPath(`${prefix}${route.path}`);
        actual.add(`${route.method.toUpperCase()} ${fullPath}`);
      }
    }

    const stale: string[] = [];
    for (const [path, pathItem] of Object.entries(doc.paths ?? {})) {
      for (const method of Object.keys(pathItem as object)) {
        if (!['get', 'post', 'patch', 'put', 'delete'].includes(method)) continue;
        const key = `${method.toUpperCase()} ${path}`;
        if (!actual.has(key)) stale.push(key);
      }
    }

    expect(stale).toEqual([]);
  });

  it('documents the intentional gap: health and the docs endpoints themselves are excluded from the versioned OpenAPI contract', () => {
    const doc = generateOpenApiDocument();
    const paths = Object.keys(doc.paths ?? {});
    // health.routes.ts (GET /, /live, /ready under /health) is an
    // infrastructure/liveness probe, not a versioned API resource — see
    // docs/api.md and generateOpenApiDocument's own description.
    // docs.routes.ts (/api/docs, /api/docs/openapi.json) is self-
    // referential — the document describing itself would be circular.
    expect(paths.some((p) => p.startsWith('/health'))).toBe(false);
    expect(paths.some((p) => p.startsWith('/api/docs'))).toBe(false);
  });
});
