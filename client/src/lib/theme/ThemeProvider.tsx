import { useCallback, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { ThemeContext, type Theme } from './context';

const STORAGE_KEY = 'sentinelx-theme';

function getInitialTheme(): Theme {
  if (typeof window === 'undefined') return 'dark';
  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (stored === 'light' || stored === 'dark') return stored;
  return window.matchMedia?.('(prefers-color-scheme: light)')?.matches ? 'light' : 'dark';
}

function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.classList.toggle('dark', theme === 'dark');
  root.style.colorScheme = theme;
  window.localStorage.setItem(STORAGE_KEY, theme);
}

/**
 * Purely a UI preference (which palette renders) — unrelated to the
 * access/refresh token rules in lib/auth/tokenStore.ts. Persisting it in
 * localStorage carries none of the XSS-token-theft risk that persisting
 * auth state would, so it's fine here even though auth state must never
 * touch localStorage.
 *
 * `setTheme`/`toggleTheme` apply the `.dark` class to <html> synchronously,
 * before updating React state — anything that reads resolved colors from
 * computed style during the same render (features/dashboard/chartColors.ts)
 * would otherwise read one frame stale, since a `useEffect`-based class
 * toggle runs after the render that consumes it.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(getInitialTheme);

  useLayoutEffect(() => {
    applyTheme(theme);
    // Only the initial-mount sync belongs here — setTheme/toggleTheme
    // below apply subsequent changes eagerly themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setTheme = useCallback((next: Theme) => {
    applyTheme(next);
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next: Theme = prev === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      return next;
    });
  }, []);

  const value = useMemo(() => ({ theme, setTheme, toggleTheme }), [theme, setTheme, toggleTheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
