import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AbuseIpDbProvider } from '../../src/integrations/abuseIpDb.provider';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('AbuseIpDbProvider', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('never calls fetch for a non-IP subject — rejects before any network attempt (SSRF/misuse guard)', async () => {
    const provider = new AbuseIpDbProvider('test-key');

    await expect(provider.check('not-an-ip')).rejects.toThrow(/non-IP subject/);
    await expect(provider.check('http://internal.example/admin')).rejects.toThrow(/non-IP subject/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('only ever fetches the fixed AbuseIPDB endpoint, with the IP as a query parameter and the key as a header — never a caller-influenced URL', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        data: {
          ipAddress: '203.0.113.5',
          abuseConfidenceScore: 0,
          totalReports: 0,
          isPublic: true,
        },
      }),
    );
    const provider = new AbuseIpDbProvider('secret-key', 5000);

    await provider.check('203.0.113.5');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(calledUrl.origin + calledUrl.pathname).toBe('https://api.abuseipdb.com/api/v2/check');
    expect(calledUrl.searchParams.get('ipAddress')).toBe('203.0.113.5');
    expect((calledInit.headers as Record<string, string>).Key).toBe('secret-key');
  });

  it('maps a high abuse score to malicious: true', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        data: {
          ipAddress: '198.51.100.1',
          abuseConfidenceScore: 87,
          totalReports: 12,
          isPublic: true,
        },
      }),
    );
    const provider = new AbuseIpDbProvider('test-key');

    const result = await provider.check('198.51.100.1');

    expect(result).toMatchObject({
      malicious: true,
      confidence: 87,
      provider: 'abuseipdb',
      categories: ['reported'],
    });
  });

  it('maps a low abuse score to malicious: false', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        data: {
          ipAddress: '198.51.100.2',
          abuseConfidenceScore: 3,
          totalReports: 0,
          isPublic: true,
        },
      }),
    );
    const provider = new AbuseIpDbProvider('test-key');

    const result = await provider.check('198.51.100.2');

    expect(result.malicious).toBe(false);
  });

  it('throws a specific error on a 429 rate-limit response, rather than silently reporting clean', async () => {
    fetchMock.mockResolvedValue(jsonResponse(429, { errors: [{ detail: 'Too many requests' }] }));
    const provider = new AbuseIpDbProvider('test-key');

    await expect(provider.check('198.51.100.3')).rejects.toThrow(/rate limit/i);
  });

  it('throws on a non-OK, non-429 response', async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, { errors: [{ detail: 'Invalid API key' }] }));
    const provider = new AbuseIpDbProvider('bad-key');

    await expect(provider.check('198.51.100.4')).rejects.toThrow(/status 401/);
  });

  it('aborts and throws a timeout error when the request exceeds the configured timeout, rather than hanging', async () => {
    fetchMock.mockImplementation((_url: URL, init: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          const err = new Error('This operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    });
    const provider = new AbuseIpDbProvider('test-key', 10);

    await expect(provider.check('198.51.100.5')).rejects.toThrow(/timed out/);
  });
});
