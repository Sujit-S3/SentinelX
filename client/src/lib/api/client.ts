import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { getAccessToken, setAccessToken } from '../auth/tokenStore';
import { normalizeError } from './errors';
import type { ApiSuccess, RefreshResponse } from '../../types/api';

const baseURL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:4000';

/** Requests that must never trigger a refresh-and-retry — refreshing in
 *  response to their own 401 either makes no sense (register/login: there
 *  is no session yet) or would loop (refresh itself). */
const AUTH_EXEMPT_PATHS = ['/api/auth/login', '/api/auth/register', '/api/auth/refresh'];

function isAuthExempt(url: string | undefined): boolean {
  return !!url && AUTH_EXEMPT_PATHS.some((path) => url.includes(path));
}

/**
 * `withCredentials: true` is what carries the httpOnly refresh cookie to
 * `/api/auth/refresh`/`logout` automatically — application code never
 * reads or references it. The access token is attached per-request below
 * from the in-memory tokenStore, never from a persisted source.
 */
export const apiClient = axios.create({
  baseURL,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

apiClient.interceptors.request.use((config) => {
  const token = getAccessToken();
  if (token) {
    config.headers.set('Authorization', `Bearer ${token}`);
  }
  return config;
});

/** Called once, from AuthProvider, so a refresh that ultimately fails can
 *  clear the app's session state — the interceptor itself has no view of
 *  React state and shouldn't reach into it directly. */
let onAuthFailure: (() => void) | null = null;
export function setOnAuthFailure(handler: (() => void) | null): void {
  onAuthFailure = handler;
}

/**
 * Refresh mutex: however many requests fail with 401 at the same moment
 * (e.g. a dashboard page firing several queries right as the access token
 * expires), only the *first* actually calls `/api/auth/refresh` — every
 * other caller awaits that same in-flight promise instead of starting its
 * own. Without this, an expired token would trigger a refresh storm, one
 * per failed request, all racing to rotate the same refresh token (and
 * the backend treats a rotated-away token as reuse/compromise — see
 * docs/architecture.md's "Alert Deduplication"-adjacent refresh-reuse
 * design in the auth service).
 */
let refreshPromise: Promise<string> | null = null;

/**
 * Exported so every refresh call site — the interceptor's retry-on-401
 * below, *and* AuthContext's mount-time session-restoration effect (via
 * endpoints/auth.ts's `refresh()`) — shares this one mutex. Before this,
 * AuthContext called the raw endpoint directly, bypassing the guard; React
 * StrictMode's dev-only double-invocation of effects then fired two real,
 * un-deduped `/api/auth/refresh` requests on every page load (observed via
 * live browser network inspection). Both happened to resolve identically
 * here because the backend tolerates a short reuse grace window, but two
 * requests racing to rotate the same refresh token is exactly the shape of
 * the reuse-detection/chain-revocation logic it's designed to catch — this
 * mutex removes the race instead of relying on that tolerance.
 */
export async function refreshAccessToken(): Promise<string> {
  refreshPromise ??= axios
    // `undefined`, not `null`, for "no body": axios treats a `null` data
    // argument as a JSON-serializable value (typeof null === 'object') and
    // sends the literal 3-byte body "null" with Content-Type:
    // application/json — which Express's strict JSON body-parser then
    // rejects (a bare `null` isn't an object/array), turning every refresh
    // call into a 500. This is a Phase 11 live-integration finding: it
    // silently broke session restoration on every hard page load, since
    // nothing in the mocked test suite ever exercises a real axios request
    // against a real body-parser.
    .post<ApiSuccess<RefreshResponse>>(`${baseURL}/api/auth/refresh`, undefined, {
      withCredentials: true,
    })
    .then((res) => {
      const token = res.data.data.accessToken;
      setAccessToken(token);
      return token;
    })
    .finally(() => {
      refreshPromise = null;
    });
  return refreshPromise;
}

interface RetryableConfig extends InternalAxiosRequestConfig {
  _retry?: boolean;
}

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const config = error.config as RetryableConfig | undefined;
    const status = error.response?.status;

    if (status !== 401 || !config || isAuthExempt(config.url)) {
      return Promise.reject(normalizeError(error));
    }

    if (config._retry) {
      // Already retried this exact request once after a fresh token —
      // refreshing again won't help. Stop here rather than looping.
      setAccessToken(null);
      onAuthFailure?.();
      return Promise.reject(normalizeError(error));
    }

    config._retry = true;
    try {
      const token = await refreshAccessToken();
      config.headers.set('Authorization', `Bearer ${token}`);
      return apiClient(config);
    } catch {
      setAccessToken(null);
      onAuthFailure?.();
      return Promise.reject(normalizeError(error));
    }
  },
);
