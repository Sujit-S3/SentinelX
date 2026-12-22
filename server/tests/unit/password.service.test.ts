import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../../src/services/password.service';

describe('password.service', () => {
  it('hashes using Argon2id', async () => {
    const hash = await hashPassword('a-reasonably-long-password');
    expect(hash).toMatch(/^\$argon2id\$/);
  });

  it('never stores the plaintext password inside the hash', async () => {
    const hash = await hashPassword('super-secret-value-123');
    expect(hash).not.toContain('super-secret-value-123');
  });

  it('produces a different hash each time (random salt) for the same password', async () => {
    const [h1, h2] = await Promise.all([
      hashPassword('same-password'),
      hashPassword('same-password'),
    ]);
    expect(h1).not.toBe(h2);
  });

  it('verifies a correct password against its own hash', async () => {
    const hash = await hashPassword('correct-password-value');
    await expect(verifyPassword(hash, 'correct-password-value')).resolves.toBe(true);
  });

  it('rejects an incorrect password', async () => {
    const hash = await hashPassword('correct-password-value');
    await expect(verifyPassword(hash, 'wrong-password-value')).resolves.toBe(false);
  });

  it('rejects instead of throwing for a malformed/foreign hash', async () => {
    await expect(verifyPassword('not-a-real-hash', 'anything')).resolves.toBe(false);
    await expect(verifyPassword('', 'anything')).resolves.toBe(false);
  });
});
