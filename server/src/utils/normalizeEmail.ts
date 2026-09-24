/**
 * Trim + lowercase only. Deliberately not doing provider-specific tricks
 * (Gmail dot-stripping, plus-addressing removal) — those cause more
 * confusion than they prevent and aren't universal across providers.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
