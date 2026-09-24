import { describe, expect, it } from 'vitest';
import { normalizeEmail } from '../../src/utils/normalizeEmail';

describe('normalizeEmail', () => {
  it('lowercases and trims', () => {
    expect(normalizeEmail('  Mixed.Case@Example.COM  ')).toBe('mixed.case@example.com');
  });

  it('does not alter an already-normalized email', () => {
    expect(normalizeEmail('user@example.com')).toBe('user@example.com');
  });

  it('does not perform provider-specific normalization (no dot-stripping/plus-addressing)', () => {
    expect(normalizeEmail('user+tag@example.com')).toBe('user+tag@example.com');
    expect(normalizeEmail('u.s.e.r@example.com')).toBe('u.s.e.r@example.com');
  });
});
