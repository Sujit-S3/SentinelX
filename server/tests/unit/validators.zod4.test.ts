import { describe, expect, it } from 'vitest';
import {
  assignAlertSchema,
  changeAlertStatusSchema,
  listAlertsSchema,
} from '../../src/validators/alert.validators';
import { listAuditLogsSchema } from '../../src/validators/auditLog.validators';
import { loginSchema, registerSchema } from '../../src/validators/auth.validators';
import { timelineSchema, topSourcesSchema } from '../../src/validators/dashboard.validators';
import {
  createIncidentNoteSchema,
  createIncidentSchema,
} from '../../src/validators/incident.validators';
import { createEventSchema, listEventsSchema } from '../../src/validators/securityEvent.validators';

describe('Zod 4 migration & bounded resource-consumption regression tests', () => {
  it('accepts IPv4, IPv6, and loopback addresses and rejects invalid IP strings', () => {
    expect(
      createEventSchema.safeParse({ body: { type: 'SUSPICIOUS_IP', sourceIp: '198.51.100.10' } })
        .success,
    ).toBe(true);
    expect(
      createEventSchema.safeParse({ body: { type: 'SUSPICIOUS_IP', sourceIp: '::1' } }).success,
    ).toBe(true);
    expect(
      createEventSchema.safeParse({ body: { type: 'SUSPICIOUS_IP', sourceIp: '2001:db8::1' } })
        .success,
    ).toBe(true);

    const invalid = createEventSchema.safeParse({
      body: { type: 'SUSPICIOUS_IP', sourceIp: '999.999.999.999' },
    });
    expect(invalid.success).toBe(false);
    expect(listAlertsSchema.safeParse({ query: { sourceIp: 'invalid-ip' } }).success).toBe(false);
  });

  it('normalizes (trims + lowercases) emails before validating and preserves max length', () => {
    const valid = loginSchema.safeParse({
      body: { email: '  Analyst@Example.COM  ', password: 'secret' },
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.body.email).toBe('analyst@example.com');
    }

    const oversizedEmail = `${'a'.repeat(250)}@example.com`;
    expect(
      registerSchema.safeParse({
        body: { email: oversizedEmail, password: 'valid-long-password', name: 'Test User' },
      }).success,
    ).toBe(false);
  });

  it('enforces RFC 4122 UUID validation across params and filters', () => {
    expect(
      assignAlertSchema.safeParse({
        params: { id: '11111111-1111-4111-8111-111111111111' },
        body: { userId: null },
      }).success,
    ).toBe(true);
    expect(
      assignAlertSchema.safeParse({
        params: { id: '11111111-1111-1111-1111-111111111111' },
        body: { userId: null },
      }).success,
    ).toBe(false);
    expect(listAuditLogsSchema.safeParse({ query: { actorId: 'not-a-uuid' } }).success).toBe(false);
  });

  it('requires explicit UTC/offset on ISO 8601 date-time filters', () => {
    expect(
      listEventsSchema.safeParse({ query: { startDate: '2026-12-08T00:00:00Z' } }).success,
    ).toBe(true);
    expect(
      listEventsSchema.safeParse({ query: { startDate: '2026-12-08T00:00:00' } }).success,
    ).toBe(false);
  });

  it('rejects unknown fields across strict request schemas', () => {
    expect(
      registerSchema.safeParse({
        body: {
          email: 'user@example.com',
          password: 'valid-long-password',
          name: 'Viewer',
          role: 'ADMIN',
        },
      }).success,
    ).toBe(false);
    expect(
      changeAlertStatusSchema.safeParse({
        params: { id: '11111111-1111-4111-8111-111111111111' },
        body: { status: 'RESOLVED', extraField: true },
      }).success,
    ).toBe(false);
  });

  it('rejects oversized string and collection constraints cleanly in bounded time', () => {
    // Password > 128 chars
    expect(
      registerSchema.safeParse({
        body: { email: 'u@example.com', password: 'x'.repeat(129), name: 'User' },
      }).success,
    ).toBe(false);

    // Name > 100 chars
    expect(
      registerSchema.safeParse({
        body: { email: 'u@example.com', password: 'valid-long-password', name: 'n'.repeat(101) },
      }).success,
    ).toBe(false);

    // Incident title > 200, description > 5000, note > 10000
    expect(
      createIncidentSchema.safeParse({
        body: { title: 't'.repeat(201), description: 'ok', severity: 'HIGH' },
      }).success,
    ).toBe(false);
    expect(
      createIncidentSchema.safeParse({
        body: { title: 'ok', description: 'd'.repeat(5001), severity: 'HIGH' },
      }).success,
    ).toBe(false);
    expect(
      createIncidentNoteSchema.safeParse({
        params: { id: '11111111-1111-4111-8111-111111111111' },
        body: { content: 'c'.repeat(10_001) },
      }).success,
    ).toBe(false);

    // Oversized metadata collection (many keys exceeding 10KB serialized limit, bounded safely)
    const oversizedCollection: Record<string, string> = {};
    for (let i = 0; i < 600; i++) {
      oversizedCollection[`k_${i}`] = '1234567890abcdef';
    }
    expect(
      createEventSchema.safeParse({
        body: { type: 'API_ABUSE', metadata: oversizedCollection },
      }).success,
    ).toBe(false);

    // Oversized pagination / dashboard limits
    expect(listEventsSchema.safeParse({ query: { limit: '101' } }).success).toBe(false);
    expect(timelineSchema.safeParse({ query: { limit: '101' } }).success).toBe(false);
    expect(topSourcesSchema.safeParse({ query: { limit: '51' } }).success).toBe(false);
  });
});
