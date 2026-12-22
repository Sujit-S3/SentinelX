import { describe, expect, it } from 'vitest';
import {
  createEventSchema,
  eventIdParamSchema,
  listEventsSchema,
} from '../../src/validators/securityEvent.validators';

function parseBody(body: unknown) {
  return createEventSchema.safeParse({ body });
}

function parseQuery(query: unknown) {
  return listEventsSchema.safeParse({ query });
}

describe('createEventSchema', () => {
  it('accepts a minimal valid body (only type required)', () => {
    const result = parseBody({ type: 'SUSPICIOUS_IP' });
    expect(result.success).toBe(true);
  });

  it('sourceReportedSeverity is undefined (not defaulted to anything) when omitted', () => {
    const result = parseBody({ type: 'SUSPICIOUS_IP' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.body.sourceReportedSeverity).toBeUndefined();
  });

  it('rejects the `severity` field outright — it is not a recognized body field (severity trust boundary)', () => {
    const result = parseBody({ type: 'SUSPICIOUS_IP', severity: 'LOW' });
    expect(result.success).toBe(false);
  });

  it('accepts a fully populated valid body (using sourceReportedSeverity, the provisional field)', () => {
    const result = parseBody({
      type: 'API_ABUSE',
      sourceReportedSeverity: 'CRITICAL',
      sourceIp: '203.0.113.7',
      userId: '11111111-1111-4111-8111-111111111111',
      metadata: { requestCount: 500 },
    });
    expect(result.success).toBe(true);
  });

  it('rejects an invalid event type', () => {
    const result = parseBody({ type: 'NOT_A_REAL_TYPE' });
    expect(result.success).toBe(false);
  });

  it('rejects an invalid sourceReportedSeverity', () => {
    const result = parseBody({ type: 'SUSPICIOUS_IP', sourceReportedSeverity: 'SUPER_CRITICAL' });
    expect(result.success).toBe(false);
  });

  it('rejects a malformed sourceIp', () => {
    const result = parseBody({ type: 'SUSPICIOUS_IP', sourceIp: 'not-an-ip' });
    expect(result.success).toBe(false);
  });

  it('accepts a valid IPv6 sourceIp', () => {
    const result = parseBody({ type: 'SUSPICIOUS_IP', sourceIp: '2001:db8::1' });
    expect(result.success).toBe(true);
  });

  it('rejects a malformed (non-UUID) userId', () => {
    const result = parseBody({ type: 'SUSPICIOUS_IP', userId: 'not-a-uuid' });
    expect(result.success).toBe(false);
  });

  it('rejects an unknown top-level field (role/passwordHash-style injection)', () => {
    const result = parseBody({ type: 'SUSPICIOUS_IP', role: 'ADMIN' });
    expect(result.success).toBe(false);
  });

  it('rejects metadata larger than the 10KB bound', () => {
    const result = parseBody({
      type: 'SUSPICIOUS_IP',
      metadata: { blob: 'x'.repeat(20_000) },
    });
    expect(result.success).toBe(false);
  });

  it('accepts metadata comfortably under the bound', () => {
    const result = parseBody({
      type: 'SUSPICIOUS_IP',
      metadata: { note: 'observed via log shipper', count: 3 },
    });
    expect(result.success).toBe(true);
  });

  it.each([
    'password',
    'passwordHash',
    'token',
    'refreshToken',
    'authorization',
    'cookie',
    'secret',
    'apiKey',
  ])('rejects a top-level metadata key named "%s"', (key) => {
    const result = parseBody({ type: 'SUSPICIOUS_IP', metadata: { [key]: 'whatever' } });
    expect(result.success).toBe(false);
  });

  it('rejects a forbidden key one level deep in metadata', () => {
    const result = parseBody({ type: 'SUSPICIOUS_IP', metadata: { context: { token: 'x' } } });
    expect(result.success).toBe(false);
  });

  it('documents the known limit of the nested check: two levels deep is not caught', () => {
    // request.headers.authorization — "authorization" is two levels below
    // metadata's top level. The one-level-deep denylist deliberately
    // doesn't walk this far (see the comment on findForbiddenKey); this
    // test exists so that limitation is an explicit, visible fact rather
    // than a silent gap.
    const result = parseBody({
      type: 'SUSPICIOUS_IP',
      metadata: { request: { headers: { authorization: 'Bearer x' } } },
    });
    expect(result.success).toBe(true);
  });

  it('does not reject an innocuous key that merely contains a substring like "pass"', () => {
    const result = parseBody({ type: 'SUSPICIOUS_IP', metadata: { passengerCount: 3 } });
    expect(result.success).toBe(true);
  });
});

describe('listEventsSchema', () => {
  it('applies default page/limit when omitted', () => {
    const result = parseQuery({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.query.page).toBe(1);
      expect(result.data.query.limit).toBe(50);
    }
  });

  it('accepts all documented filters together', () => {
    const result = parseQuery({
      type: 'LOGIN_FAILURE',
      severity: 'HIGH',
      sourceIp: '203.0.113.7',
      userId: '11111111-1111-4111-8111-111111111111',
      startDate: '2026-01-01T00:00:00Z',
      endDate: '2026-01-31T23:59:59Z',
      page: '2',
      limit: '25',
    });
    expect(result.success).toBe(true);
  });

  it('rejects an invalid type filter', () => {
    expect(parseQuery({ type: 'NOT_REAL' }).success).toBe(false);
  });

  it('rejects an invalid severity filter', () => {
    expect(parseQuery({ severity: 'NOT_REAL' }).success).toBe(false);
  });

  it('rejects a non-ISO / ambiguous date rather than silently interpreting it', () => {
    expect(parseQuery({ startDate: '01/02/2026' }).success).toBe(false);
    expect(parseQuery({ startDate: '2026-01-01' }).success).toBe(false); // no time/offset
  });

  it('accepts a UTC "Z" date and a non-UTC offset date', () => {
    expect(parseQuery({ startDate: '2026-01-01T00:00:00Z' }).success).toBe(true);
    expect(parseQuery({ startDate: '2026-01-01T00:00:00+05:30' }).success).toBe(true);
  });

  it('rejects startDate after endDate', () => {
    const result = parseQuery({
      startDate: '2026-02-01T00:00:00Z',
      endDate: '2026-01-01T00:00:00Z',
    });
    expect(result.success).toBe(false);
  });

  it('accepts startDate equal to endDate', () => {
    const result = parseQuery({
      startDate: '2026-01-01T00:00:00Z',
      endDate: '2026-01-01T00:00:00Z',
    });
    expect(result.success).toBe(true);
  });

  it('rejects a non-positive or non-integer page', () => {
    expect(parseQuery({ page: '0' }).success).toBe(false);
    expect(parseQuery({ page: '-1' }).success).toBe(false);
    expect(parseQuery({ page: 'abc' }).success).toBe(false);
  });

  it('rejects a limit above the maximum of 100', () => {
    expect(parseQuery({ limit: '101' }).success).toBe(false);
  });

  it('accepts a limit exactly at the maximum of 100', () => {
    expect(parseQuery({ limit: '100' }).success).toBe(true);
  });

  it('rejects an unknown query field', () => {
    expect(parseQuery({ sort: 'severity' }).success).toBe(false);
  });
});

describe('eventIdParamSchema', () => {
  it('accepts a valid UUID', () => {
    const result = eventIdParamSchema.safeParse({
      params: { id: '11111111-1111-4111-8111-111111111111' },
    });
    expect(result.success).toBe(true);
  });

  it('rejects a malformed id', () => {
    const result = eventIdParamSchema.safeParse({ params: { id: 'not-a-uuid' } });
    expect(result.success).toBe(false);
  });
});
