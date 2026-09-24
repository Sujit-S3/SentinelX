import { isIP } from 'node:net';
import type { IIpReputationProvider, NormalizedReputationResult } from './types';

const ABUSEIPDB_ENDPOINT = 'https://api.abuseipdb.com/api/v2/check';

/** AbuseIPDB's own scale — a caller-configurable "malicious" cutoff would be
 *  scope creep; a fixed, documented threshold keeps this adapter's verdict
 *  as deterministic as the mock's. */
const MALICIOUS_SCORE_THRESHOLD = 50;

interface AbuseIpDbResponse {
  data: {
    ipAddress: string;
    abuseConfidenceScore: number;
    totalReports: number;
    isPublic: boolean;
  };
}

/**
 * Real IIpReputationProvider backed by AbuseIPDB's v2 `/check` endpoint.
 * Inactive unless ABUSEIPDB_API_KEY is set — see integrations/
 * ipReputation.provider.ts's getIpReputationProvider() for the switch, and
 * docs/architecture.md for the full configuration story. Only ever fetches
 * this one fixed, hardcoded endpoint — the subject IP travels as a query
 * parameter, never as part of a URL/host, and is validated as a syntactic
 * IP address before that, so this can never be turned into a fetch against
 * an arbitrary caller-influenced URL (no SSRF surface).
 */
export class AbuseIpDbProvider implements IIpReputationProvider {
  readonly providerName = 'abuseipdb';

  constructor(
    private readonly apiKey: string,
    private readonly timeoutMs: number = 5000,
  ) {}

  async check(ip: string): Promise<NormalizedReputationResult> {
    if (isIP(ip) === 0) {
      throw new Error(`AbuseIPDB provider received a non-IP subject: ${JSON.stringify(ip)}`);
    }

    const url = new URL(ABUSEIPDB_ENDPOINT);
    url.searchParams.set('ipAddress', ip);
    url.searchParams.set('maxAgeInDays', '90');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: { Key: this.apiKey, Accept: 'application/json' },
        signal: controller.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error(`AbuseIPDB request timed out after ${this.timeoutMs}ms`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }

    if (response.status === 429) {
      throw new Error('AbuseIPDB rate limit exceeded');
    }
    if (!response.ok) {
      throw new Error(`AbuseIPDB request failed with status ${response.status}`);
    }

    const body = (await response.json()) as AbuseIpDbResponse;
    const { abuseConfidenceScore, totalReports } = body.data;

    return {
      subject: ip,
      malicious: abuseConfidenceScore >= MALICIOUS_SCORE_THRESHOLD,
      confidence: abuseConfidenceScore,
      categories: totalReports > 0 ? ['reported'] : [],
      provider: this.providerName,
      checkedAt: new Date(),
    };
  }
}
