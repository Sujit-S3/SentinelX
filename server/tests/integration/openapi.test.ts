import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { generateOpenApiDocument } from '../../src/openapi/registry';

describe('generateOpenApiDocument', () => {
  it('generates a valid, JSON-serializable OpenAPI 3.0 document', () => {
    const doc = generateOpenApiDocument();
    expect(doc.openapi).toBe('3.0.0');
    expect(() => JSON.stringify(doc)).not.toThrow();
  });

  it('documents every implemented API endpoint group (Phase 8: full contract coverage)', () => {
    const doc = generateOpenApiDocument();
    const paths = Object.keys(doc.paths ?? {});

    expect(paths).toContain('/api/auth/register');
    expect(paths).toContain('/api/auth/login');
    expect(paths).toContain('/api/auth/refresh');
    expect(paths).toContain('/api/auth/logout');
    expect(paths).toContain('/api/auth/me');
    expect(paths).toContain('/api/users');
    expect(paths).toContain('/api/users/{id}');

    expect(paths).toContain('/api/events');
    expect(paths).toContain('/api/events/{id}');
    expect(doc.paths?.['/api/events']).toHaveProperty('post');
    expect(doc.paths?.['/api/events']).toHaveProperty('get');

    expect(paths).toContain('/api/alerts');
    expect(paths).toContain('/api/alerts/{id}');
    expect(paths).toContain('/api/alerts/{id}/status');
    expect(paths).toContain('/api/alerts/{id}/assign');
    expect(paths).toContain('/api/alerts/{id}/promote-to-incident');
    expect(paths).toContain('/api/incidents');
    expect(paths).toContain('/api/incidents/{id}');
    expect(paths).toContain('/api/incidents/{id}/status');
    expect(paths).toContain('/api/incidents/{id}/assign');
    expect(paths).toContain('/api/incidents/{id}/notes');
    expect(paths).toContain('/api/audit-logs');
    expect(paths).toContain('/api/dashboard/summary');
    expect(paths).toContain('/api/dashboard/trends');
    expect(paths).toContain('/api/dashboard/severity-distribution');
    expect(paths).toContain('/api/dashboard/timeline');
    expect(paths).toContain('/api/dashboard/top-sources');

    // Deliberately excluded — infrastructure/liveness probes, not
    // versioned API resources (see docs/api.md and the contract test below).
    expect(paths.some((p) => p.includes('/health'))).toBe(false);
  });

  it('every documented operation declares bearer auth and covers the standard error codes', () => {
    const doc = generateOpenApiDocument();
    const operations = [
      doc.paths?.['/api/events']?.post,
      doc.paths?.['/api/events']?.get,
      doc.paths?.['/api/events/{id}']?.get,
      doc.paths?.['/api/alerts']?.get,
      doc.paths?.['/api/alerts/{id}']?.get,
      doc.paths?.['/api/alerts/{id}/status']?.patch,
      doc.paths?.['/api/alerts/{id}/assign']?.patch,
      doc.paths?.['/api/alerts/{id}/promote-to-incident']?.post,
      doc.paths?.['/api/incidents']?.get,
      doc.paths?.['/api/incidents']?.post,
      doc.paths?.['/api/incidents/{id}']?.get,
      doc.paths?.['/api/incidents/{id}/status']?.patch,
      doc.paths?.['/api/incidents/{id}/assign']?.patch,
      doc.paths?.['/api/incidents/{id}/notes']?.post,
      doc.paths?.['/api/audit-logs']?.get,
      doc.paths?.['/api/dashboard/summary']?.get,
      doc.paths?.['/api/dashboard/trends']?.get,
      doc.paths?.['/api/dashboard/severity-distribution']?.get,
      doc.paths?.['/api/dashboard/timeline']?.get,
      doc.paths?.['/api/dashboard/top-sources']?.get,
    ];
    for (const op of operations) {
      expect(op?.security).toEqual([{ bearerAuth: [] }]);
      expect(Object.keys(op?.responses ?? {})).toEqual(
        expect.arrayContaining(['400', '401', '403', '429', '500']),
      );
    }
  });

  it('the two status-transition endpoints document 409 for illegal/conflicting transitions', () => {
    const doc = generateOpenApiDocument();
    expect(Object.keys(doc.paths?.['/api/alerts/{id}/status']?.patch?.responses ?? {})).toContain(
      '409',
    );
    expect(
      Object.keys(doc.paths?.['/api/incidents/{id}/status']?.patch?.responses ?? {}),
    ).toContain('409');
  });

  it('auth endpoints document only the response codes they can actually produce (no bearer 401/403 on public routes)', () => {
    const doc = generateOpenApiDocument();

    // Public — no requireAuth/requireRole in the middleware chain at all,
    // so a generic "missing access token" 401 or a role-based 403 would be
    // a documented response the route structurally cannot produce.
    for (const path of [
      '/api/auth/register',
      '/api/auth/login',
      '/api/auth/refresh',
      '/api/auth/logout',
    ]) {
      const op = doc.paths?.[path]?.post;
      expect(op?.security).not.toEqual([{ bearerAuth: [] }]);
      expect(Object.keys(op?.responses ?? {})).not.toContain('403');
    }

    // login does produce a real (generically-worded) 401 for bad credentials.
    expect(Object.keys(doc.paths?.['/api/auth/login']?.post?.responses ?? {})).toContain('401');
    // register/logout never do.
    expect(Object.keys(doc.paths?.['/api/auth/register']?.post?.responses ?? {})).not.toContain(
      '401',
    );
    expect(Object.keys(doc.paths?.['/api/auth/logout']?.post?.responses ?? {})).not.toContain(
      '401',
    );

    // refresh/logout authenticate via the httpOnly cookie, not a bearer token.
    expect(doc.paths?.['/api/auth/refresh']?.post?.security).toEqual([{ cookieAuth: [] }]);
    expect(doc.paths?.['/api/auth/logout']?.post?.security).toEqual([{ cookieAuth: [] }]);

    // /me is bearer-authenticated with no role restriction: 401 real, 403 not.
    const meOp = doc.paths?.['/api/auth/me']?.get;
    expect(meOp?.security).toEqual([{ bearerAuth: [] }]);
    expect(Object.keys(meOp?.responses ?? {})).toContain('401');
    expect(Object.keys(meOp?.responses ?? {})).not.toContain('403');
  });

  it('user endpoints are ADMIN-only and documented as such', () => {
    const doc = generateOpenApiDocument();
    for (const op of [doc.paths?.['/api/users']?.get, doc.paths?.['/api/users/{id}']?.get]) {
      expect(op?.security).toEqual([{ bearerAuth: [] }]);
      expect(Object.keys(op?.responses ?? {})).toEqual(
        expect.arrayContaining(['401', '403', '500']),
      );
    }
    expect(Object.keys(doc.paths?.['/api/users/{id}']?.get?.responses ?? {})).toContain('404');
  });

  it('the users list endpoint documents the standard pagination response envelope (Phase 8 fix: previously nested users/total/page/limit with no totalPages)', () => {
    const doc = generateOpenApiDocument();
    const schema = doc.paths?.['/api/users']?.get?.responses?.['200'] as
      | { content?: { 'application/json'?: { schema?: { properties?: Record<string, unknown> } } } }
      | undefined;
    const properties = schema?.content?.['application/json']?.schema?.properties;
    expect(properties).toHaveProperty('pagination');
    expect(properties).toHaveProperty('data');
  });

  it('the audit-logs endpoint documents bearer auth, its query filters, and the ADMIN-only 403', () => {
    const doc = generateOpenApiDocument();
    const op = doc.paths?.['/api/audit-logs']?.get;
    expect(op?.security).toEqual([{ bearerAuth: [] }]);
    expect(Object.keys(op?.responses ?? {})).toEqual(
      expect.arrayContaining(['200', '400', '401', '403', '429', '500']),
    );
    const paramNames = (op?.parameters ?? []).map((p) => ('name' in p ? p.name : undefined));
    expect(paramNames).toEqual(
      expect.arrayContaining([
        'action',
        'resourceType',
        'resourceId',
        'actorId',
        'startDate',
        'endDate',
        'page',
        'limit',
      ]),
    );
  });

  it('every dashboard endpoint documents its own query parameters', () => {
    const doc = generateOpenApiDocument();
    const paramNamesOf = (op?: { parameters?: unknown[] }) =>
      (op?.parameters ?? []).map((p) =>
        p && typeof p === 'object' && 'name' in p ? p.name : undefined,
      );

    expect(paramNamesOf(doc.paths?.['/api/dashboard/summary']?.get)).toEqual(
      expect.arrayContaining(['startDate', 'endDate']),
    );
    expect(paramNamesOf(doc.paths?.['/api/dashboard/trends']?.get)).toEqual(
      expect.arrayContaining(['startDate', 'endDate', 'interval']),
    );
    expect(paramNamesOf(doc.paths?.['/api/dashboard/severity-distribution']?.get)).toEqual(
      expect.arrayContaining(['startDate', 'endDate']),
    );
    expect(paramNamesOf(doc.paths?.['/api/dashboard/timeline']?.get)).toEqual(
      expect.arrayContaining(['startDate', 'endDate', 'limit']),
    );
    expect(paramNamesOf(doc.paths?.['/api/dashboard/top-sources']?.get)).toEqual(
      expect.arrayContaining(['startDate', 'endDate', 'limit']),
    );
  });

  it('dashboard endpoints do not restrict by role in their documentation (all three roles read)', () => {
    const doc = generateOpenApiDocument();
    for (const path of [
      '/api/dashboard/summary',
      '/api/dashboard/trends',
      '/api/dashboard/severity-distribution',
      '/api/dashboard/timeline',
      '/api/dashboard/top-sources',
    ]) {
      const description = doc.paths?.[path]?.get?.description ?? '';
      expect(description).toContain('ADMIN, ANALYST, and VIEWER');
    }
  });
});

describe('GET /api/docs', () => {
  const app = createApp();

  it('serves the raw OpenAPI document as JSON', async () => {
    const res = await request(app).get('/api/docs/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.0.0');
  });

  it('serves the Swagger UI page', async () => {
    const res = await request(app).get('/api/docs/');
    expect(res.status).toBe(200);
    expect(res.text).toContain('swagger-ui');
  });
});
