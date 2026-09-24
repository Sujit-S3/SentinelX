import { beforeEach, describe, expect, it, vi } from 'vitest';

// Hoist fetch mock so vi.mock hoisting works correctly
const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

import { VirusTotalDomainProvider } from '../../src/integrations/virusTotalDomain.provider';

function makeVtResponse(
  malicious: number,
  suspicious: number,
  harmless: number,
  undetected: number,
  categories?: Record<string, string>,
) {
  return {
    data: {
      attributes: {
        last_analysis_stats: { malicious, suspicious, harmless, undetected, timeout: 0 },
        categories,
      },
    },
  };
}

function okResponse(body: unknown) {
  return Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as Response);
}

describe('VirusTotalDomainProvider', () => {
  let provider: VirusTotalDomainProvider;

  beforeEach(() => {
    provider = new VirusTotalDomainProvider('test-api-key', 5000);
    mockFetch.mockReset();
  });

  it('sends request with correct headers and URL', async () => {
    mockFetch.mockResolvedValueOnce(okResponse(makeVtResponse(0, 0, 80, 20)));
    await provider.check('example.com');

    expect(mockFetch).toHaveBeenCalledOnce();
    const [url, opts] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://www.virustotal.com/api/v3/domains/example.com');
    expect((opts.headers as Record<string, string>)['x-apikey']).toBe('test-api-key');
    expect((opts.headers as Record<string, string>)['Accept']).toBe('application/json');
  });

  it('returns malicious: false when all engines are clean', async () => {
    mockFetch.mockResolvedValueOnce(okResponse(makeVtResponse(0, 0, 80, 20)));
    const result = await provider.check('safe.example.com');
    expect(result.malicious).toBe(false);
    expect(result.confidence).toBe(0);
    expect(result.provider).toBe('virustotal-domain');
    expect(result.subject).toBe('safe.example.com');
  });

  it('returns malicious: true when >= 10% of engines flag as malicious', async () => {
    // 10 malicious, 90 clean = exactly 10%
    mockFetch.mockResolvedValueOnce(okResponse(makeVtResponse(10, 0, 90, 0)));
    const result = await provider.check('evil.example.com');
    expect(result.malicious).toBe(true);
    expect(result.confidence).toBe(10);
  });

  it('returns malicious: false when fewer than 10% flag as malicious', async () => {
    // 5 malicious, 95 clean = 5% — below threshold
    mockFetch.mockResolvedValueOnce(okResponse(makeVtResponse(5, 0, 95, 0)));
    const result = await provider.check('marginal.example.com');
    expect(result.malicious).toBe(false);
  });

  it('caps confidence at 95', async () => {
    // 100% malicious votes → confidence would be 100, should be capped at 95
    mockFetch.mockResolvedValueOnce(okResponse(makeVtResponse(100, 0, 0, 0)));
    const result = await provider.check('terrible.example.com');
    expect(result.malicious).toBe(true);
    expect(result.confidence).toBe(95);
  });

  it('returns categories from VT categories attribute', async () => {
    const body = makeVtResponse(20, 0, 80, 0, {
      'engine-a': 'phishing',
      'engine-b': 'malware',
      'engine-c': 'phishing', // duplicate — should be deduped
    });
    mockFetch.mockResolvedValueOnce(okResponse(body));
    const result = await provider.check('phishing.example.com');
    expect(result.categories).toContain('phishing');
    expect(result.categories).toContain('malware');
    expect(result.categories).toHaveLength(2); // deduped
  });

  it('handles 404 (domain not indexed) gracefully as not-malicious with zero confidence', async () => {
    mockFetch.mockResolvedValueOnce(
      Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) } as Response),
    );
    const result = await provider.check('unknown.example.com');
    expect(result.malicious).toBe(false);
    expect(result.confidence).toBe(0);
    expect(result.categories).toContain('not-indexed');
  });

  it('throws on 429 rate-limit response', async () => {
    mockFetch.mockResolvedValueOnce(
      Promise.resolve({ ok: false, status: 429, json: () => Promise.resolve({}) } as Response),
    );
    await expect(provider.check('rate-limited.example.com')).rejects.toThrow(
      'VirusTotal rate limit exceeded',
    );
  });

  it('throws on other non-ok HTTP status', async () => {
    mockFetch.mockResolvedValueOnce(
      Promise.resolve({ ok: false, status: 503, json: () => Promise.resolve({}) } as Response),
    );
    await expect(provider.check('error.example.com')).rejects.toThrow(
      'VirusTotal request failed with status 503',
    );
  });

  it('throws on timeout (AbortError)', async () => {
    mockFetch.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          setTimeout(() => reject(err), 0);
        }),
    );
    const fastProvider = new VirusTotalDomainProvider('key', 1);
    await expect(fastProvider.check('slow.example.com')).rejects.toThrow(/timed out/);
  });

  it('rejects domains with path components (strips to hostname)', async () => {
    mockFetch.mockResolvedValueOnce(okResponse(makeVtResponse(0, 0, 80, 20)));
    await provider.check('example.com/some/path');
    const [url] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://www.virustotal.com/api/v3/domains/example.com');
  });

  it('strips http:// scheme prefix before embedding in URL', async () => {
    mockFetch.mockResolvedValueOnce(okResponse(makeVtResponse(0, 0, 80, 20)));
    await provider.check('http://example.com');
    const [url] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://www.virustotal.com/api/v3/domains/example.com');
  });

  it('rejects inputs that look like SSRF attempts (non-hostname chars)', async () => {
    await expect(provider.check('../../etc/passwd')).rejects.toThrow(
      /unsanitizable domain/,
    );
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('handles zero total votes (domain not yet analyzed) as not-malicious', async () => {
    mockFetch.mockResolvedValueOnce(okResponse(makeVtResponse(0, 0, 0, 0)));
    const result = await provider.check('new.example.com');
    expect(result.malicious).toBe(false);
    expect(result.confidence).toBe(0);
  });
});
