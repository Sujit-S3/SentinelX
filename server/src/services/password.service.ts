import argon2 from 'argon2';

/**
 * OWASP-recommended minimum Argon2id parameters (memory-hard, GPU-resistant).
 * https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
 */
const ARGON2_OPTIONS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 19456, // 19 MiB
  timeCost: 2,
  parallelism: 1,
};

/**
 * Hashes are self-describing ($argon2id$v=..$m=..,t=..,p=..$salt$hash), so
 * verification doesn't need the original parameters passed back in —
 * argon2.verify reads them from the hash itself, and the library's compare
 * is constant-time by design.
 */
export async function hashPassword(plainPassword: string): Promise<string> {
  return argon2.hash(plainPassword, ARGON2_OPTIONS);
}

export async function verifyPassword(hash: string, plainPassword: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plainPassword);
  } catch {
    // Malformed/foreign hash (e.g. corrupted data) — treat as a failed
    // verification, never throw out of the auth flow.
    return false;
  }
}
