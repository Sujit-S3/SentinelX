/**
 * The access token lives here and only here: a plain module-scoped
 * variable, never localStorage/sessionStorage/React state. React
 * (AuthContext) mirrors "is there a token" as render state for UI
 * purposes, but the token *value* itself is read directly from this
 * module by the axios interceptor on every request — synchronous, no
 * React round-trip needed for something as hot-path as request signing.
 *
 * The refresh token never appears anywhere in this codebase: it is an
 * httpOnly cookie the browser attaches automatically
 * (`withCredentials: true` in lib/api/client.ts) and that client-side
 * JavaScript is physically unable to read.
 */
let accessToken: string | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}
