import { z } from 'zod';

const emailSchema = z.string().trim().toLowerCase().email('Invalid email address').max(255);

/**
 * .strict() rejects unknown keys outright (e.g. a client-supplied `role`
 * or `passwordHash`) rather than silently stripping them — both a clearer
 * error for a legitimate client and a harder boundary against injection
 * attempts, on top of the fact that the service layer never reads
 * anything from this body except email/password/name regardless.
 */
export const registerSchema = z.object({
  body: z
    .object({
      email: emailSchema,
      // Length over composition rules, per current NIST 800-63B guidance —
      // arbitrary uppercase/digit/symbol requirements push users toward
      // predictable patterns (Password1!) more than they add real entropy.
      password: z
        .string()
        .min(12, 'Password must be at least 12 characters')
        .max(128, 'Password must be at most 128 characters'),
      name: z.string().trim().min(1, 'Name is required').max(100),
    })
    .strict(),
});

export const loginSchema = z.object({
  body: z
    .object({
      email: emailSchema,
      // No policy re-enforcement on login: a password valid under a past
      // policy must still be able to log in. Argon2 verification is the
      // real check; this just bounds input size.
      password: z.string().min(1, 'Password is required').max(128),
    })
    .strict(),
});
