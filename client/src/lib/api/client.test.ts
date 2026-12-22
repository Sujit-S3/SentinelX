import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Shared between the vi.mock factory and the test bodies below — must go
 *  through vi.hoisted() so it's initialized before the (also-hoisted)
 *  vi.mock('axios', ...) factory runs, not after. */
const { requestUse, responseUse, mockPost, mockApiClientInstance } = vi.hoisted(() => {
  const requestUse = vi.fn();
  const responseUse = vi.fn();
  const mockPost = vi.fn();
  /** apiClient itself must be callable (client.ts retries a failed request
   *  via `apiClient(config)`), so the mock is a callable function with the
   *  same `interceptors`/`defaults` surface a real axios instance exposes. */
  const mockApiClientInstance = Object.assign(vi.fn(), {
    interceptors: { request: { use: requestUse }, response: { use: responseUse } },
    defaults: {},
  });
  return { requestUse, responseUse, mockPost, mockApiClientInstance };
});

vi.mock('axios', () => ({
  default: {
    create: vi.fn(() => mockApiClientInstance),
    post: mockPost,
  },
}));

// Imported *after* the mock so client.ts's own `axios.create(...)` call at
// module-init time returns the mocked instance above.
const { setAccessToken, getAccessToken } = await import('../auth/tokenStore');
const { setOnAuthFailure, refreshAccessToken } = await import('./client');

function makeHeaders() {
  const store = new Map<string, string>();
  return {
    set: (key: string, value: string) => store.set(key, value),
    get: (key: string) => store.get(key),
  };
}

function makeAxiosError(opts: { status: number; url: string; retried?: boolean }) {
  return {
    response: {
      status: opts.status,
      headers: {},
      data: { success: false, error: { code: 'X', message: 'x' } },
    },
    config: { url: opts.url, headers: makeHeaders(), _retry: opts.retried },
  };
}

// client.ts registers its interceptors exactly once, at module-import
// time above — captured here, before any beforeEach's vi.clearAllMocks()
// wipes requestUse/responseUse's call history for per-test isolation.
const requestHandler = requestUse.mock.calls[0]?.[0] as (config: unknown) => unknown;
const responseErrorHandler = responseUse.mock.calls[0]?.[1] as (error: unknown) => unknown;

describe('apiClient request interceptor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setAccessToken(null);
  });

  it('attaches Authorization: Bearer <token> when a token is set', () => {
    setAccessToken('abc123');
    const config = { headers: makeHeaders() };
    requestHandler(config);
    expect((config.headers as ReturnType<typeof makeHeaders>).get('Authorization')).toBe(
      'Bearer abc123',
    );
  });

  it('omits the Authorization header when there is no token', () => {
    const config = { headers: makeHeaders() };
    requestHandler(config);
    expect((config.headers as ReturnType<typeof makeHeaders>).get('Authorization')).toBeUndefined();
  });
});

describe('apiClient response interceptor — refresh-and-retry', () => {
  let onAuthFailure: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    vi.clearAllMocks();
    setAccessToken('expired-token');
    onAuthFailure = vi.fn<() => void>();
    setOnAuthFailure(onAuthFailure);
    mockPost.mockResolvedValue({ data: { success: true, data: { accessToken: 'fresh-token' } } });
    mockApiClientInstance.mockResolvedValue({ data: { success: true, data: {} } });
  });

  afterEach(() => setOnAuthFailure(null));

  it('never attempts a refresh for the login endpoint itself (avoids a pointless call)', async () => {
    await expect(
      responseErrorHandler(makeAxiosError({ status: 401, url: '/api/auth/login' })),
    ).rejects.toBeDefined();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('refreshes once and retries the original request on a first 401', async () => {
    const error = makeAxiosError({ status: 401, url: '/api/alerts' });

    await responseErrorHandler(error);

    // `undefined`, not `null` — a live-infrastructure regression: axios
    // treats a `null` data argument as JSON-serializable (typeof null ===
    // 'object') and sends the literal body "null" with Content-Type:
    // application/json, which a real Express body-parser in strict mode
    // rejects with 400. This test previously asserted the buggy `null`
    // call directly, which is exactly why it never caught the defect — see
    // server/tests/integration/errorHandler.test.ts for the server-side
    // half of this regression.
    expect(mockPost).toHaveBeenCalledWith(expect.stringContaining('/api/auth/refresh'), undefined, {
      withCredentials: true,
    });
    expect(getAccessToken()).toBe('fresh-token');
    expect(mockApiClientInstance).toHaveBeenCalledWith(error.config);
    expect((error.config.headers as ReturnType<typeof makeHeaders>).get('Authorization')).toBe(
      'Bearer fresh-token',
    );
    expect(onAuthFailure).not.toHaveBeenCalled();
  });

  it('does not attempt a second refresh when the retried request itself 401s again — stops and logs out', async () => {
    const error = makeAxiosError({ status: 401, url: '/api/alerts', retried: true });

    await expect(responseErrorHandler(error)).rejects.toBeDefined();

    expect(mockPost).not.toHaveBeenCalled();
    expect(getAccessToken()).toBeNull();
    expect(onAuthFailure).toHaveBeenCalledTimes(1);
  });

  it('clears the session and calls onAuthFailure when the refresh call itself fails', async () => {
    mockPost.mockRejectedValue(new Error('refresh rejected'));

    await expect(
      responseErrorHandler(makeAxiosError({ status: 401, url: '/api/alerts' })),
    ).rejects.toBeDefined();

    expect(getAccessToken()).toBeNull();
    expect(onAuthFailure).toHaveBeenCalledTimes(1);
  });

  it('does not touch non-401 errors at all (no refresh, no retry)', async () => {
    await expect(
      responseErrorHandler(makeAxiosError({ status: 500, url: '/api/alerts' })),
    ).rejects.toBeDefined();
    expect(mockPost).not.toHaveBeenCalled();
    expect(mockApiClientInstance).not.toHaveBeenCalled();
  });

  it('a refresh storm — several concurrent 401s — triggers exactly one network refresh call, not one per request', async () => {
    const errors = [
      makeAxiosError({ status: 401, url: '/api/alerts' }),
      makeAxiosError({ status: 401, url: '/api/incidents' }),
      makeAxiosError({ status: 401, url: '/api/dashboard/summary' }),
    ];

    await Promise.all(errors.map((error) => responseErrorHandler(error)));

    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockApiClientInstance).toHaveBeenCalledTimes(3);
  });
});

describe('refreshAccessToken — single-flight guard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setAccessToken(null);
    mockPost.mockResolvedValue({ data: { success: true, data: { accessToken: 'fresh-token' } } });
  });

  it("two concurrent callers — e.g. React StrictMode double-invoking AuthContext's mount effect — share one network call and one resolved token", async () => {
    const [tokenA, tokenB] = await Promise.all([refreshAccessToken(), refreshAccessToken()]);

    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(tokenA).toBe('fresh-token');
    expect(tokenB).toBe('fresh-token');
    expect(getAccessToken()).toBe('fresh-token');
  });

  it('a call after the first in-flight refresh settles starts a genuinely new request (the mutex does not wedge open)', async () => {
    await refreshAccessToken();
    expect(mockPost).toHaveBeenCalledTimes(1);

    mockPost.mockResolvedValue({ data: { success: true, data: { accessToken: 'second-token' } } });
    const token = await refreshAccessToken();

    expect(mockPost).toHaveBeenCalledTimes(2);
    expect(token).toBe('second-token');
  });

  it('when the shared refresh fails, every concurrent caller rejects — none is left hanging or silently authenticated', async () => {
    mockPost.mockRejectedValue(new Error('refresh rejected'));

    const results = await Promise.allSettled([refreshAccessToken(), refreshAccessToken()]);

    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(results[0].status).toBe('rejected');
    expect(results[1].status).toBe('rejected');
    expect(getAccessToken()).toBeNull();
  });
});
