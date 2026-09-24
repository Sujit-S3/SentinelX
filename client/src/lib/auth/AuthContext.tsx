import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { setOnAuthFailure } from '../api/client';
import * as authApi from '../api/endpoints/auth';
import { ApiError } from '../api/errors';
import { AuthContext, type AuthContextValue, type AuthStatus } from './context';
import { setAccessToken } from './tokenStore';
import type { LoginInput, RegisterInput } from '../api/endpoints/auth';
import type { User } from '../../types/api';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');

  const clearSession = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    setStatus('unauthenticated');
  }, []);

  // Session restoration: there is no persisted access token to restore
  // (by design — it only ever lives in memory), so "restoring a session"
  // on a fresh page load means asking the backend, via the httpOnly
  // refresh cookie, for a new one. A 401 here just means "no valid
  // session" — not an error to surface.
  useEffect(() => {
    let cancelled = false;
    async function restore() {
      try {
        const { accessToken } = await authApi.refresh();
        setAccessToken(accessToken);
        const currentUser = await authApi.getCurrentUser();
        if (!cancelled) {
          setUser(currentUser);
          setStatus('authenticated');
        }
      } catch {
        if (!cancelled) {
          setAccessToken(null);
          setStatus('unauthenticated');
        }
      }
    }
    void restore();
    return () => {
      cancelled = true;
    };
  }, []);

  // Registered once so a background request's refresh-retry (see
  // lib/api/client.ts) can end the session the same way an explicit
  // logout does, if the refresh token has since expired/been revoked.
  useEffect(() => {
    setOnAuthFailure(clearSession);
    return () => setOnAuthFailure(null);
  }, [clearSession]);

  const login = useCallback(async (input: LoginInput) => {
    const result = await authApi.login(input);
    setAccessToken(result.accessToken);
    setUser(result.user);
    setStatus('authenticated');
  }, []);

  const register = useCallback(async (input: RegisterInput) => {
    await authApi.register(input);
    // Registration does not itself establish a session (no tokens
    // returned) — the caller (RegisterPage) is expected to route to
    // /login afterward, matching the backend's actual contract rather
    // than assuming an auto-login that doesn't exist.
  }, []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch (err) {
      // Logout is best-effort client-side too: even if the network call
      // fails (e.g. already unreachable), the local session still clears.
      if (!(err instanceof ApiError)) throw err;
    } finally {
      clearSession();
    }
  }, [clearSession]);

  const value = useMemo<AuthContextValue>(
    () => ({ user, status, login, register, logout }),
    [user, status, login, register, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
