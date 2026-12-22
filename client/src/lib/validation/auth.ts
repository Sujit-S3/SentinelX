import { z } from 'zod';

/** Mirrors server/src/validators/auth.validators.ts exactly — client-side
 *  validation is a UX nicety (fail fast, no round trip for an obviously
 *  short password); the backend re-validates identically and is what
 *  actually enforces this. */
export const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

export type LoginFormValues = z.infer<typeof loginSchema>;

export const registerSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z
    .string()
    .min(12, 'Password must be at least 12 characters')
    .max(128, 'Password must be at most 128 characters'),
  name: z
    .string()
    .trim()
    .min(1, 'Name is required')
    .max(100, 'Name must be at most 100 characters'),
});

export type RegisterFormValues = z.infer<typeof registerSchema>;
