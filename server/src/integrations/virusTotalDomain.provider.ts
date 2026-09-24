import type { IDomainReputationProvider, NormalizedReputationResult } from './types';

const VIRUSTOTAL_ENDPOINT = 'https://www.virustotal.com/api/v3/domains';

/** A domain is considered malicious when this fraction (0–1) of VirusTotal's
 *  analysis engines flag it. 0.10 = 10% — a conservative threshold that
 *  matches AbuseIPDB's 50-point scale philosophy: some false-positive
 *  tolerance in exchange for reduced missed-detection risk. */
const MALICIOUS_VOTE_FRACTION = 0.1;

interface VirusTotalDomainAnalysis {
  malicious: number;
  suspicious: number;
  harmless: number;
  undetected: number;
  timeout: number;
}

interface VirusTotalDomainResponse {
  data: {
    attributes: {
      last_analysis_stats: VirusTotalDomainAnalysis;
      last_analysis_results?: Record<string, { category: string; engine_name: string }>;
      categories?: Record<string, string>;
    };
  };
}

/**
 * Sanitizes a domain name before embedding it in a URL path segment.
 * Rejects anything that looks like it could escape the path (slashes,
 * non-ASCII, control chars) so this can never be turned into a fetch
 * against an attacker-influenced URL (no SSRF surface beyond the fixed
 * VirusTotal host).
 */
function sanitizeDomain(input: string): string {
  const trimmed = input.trim().toLowerCase();
  // Strip leading scheme if accidentally included
  const withoutScheme = trimmed.replace(/^https?:\/\//, '').split('/')[0] ?? '';
  // Allow only printable ASCII hostname chars (letters, digits, dots, hyphens).
  // Also reject path-traversal sequences (consecutive dots) and empty results.
  if (
    !/^[a-z0-9.-]+$/.test(withoutScheme) ||
    withoutScheme.length === 0 ||
    // Reject path-traversal: any label that is only dots (e.g. "..", "...") is not a valid hostname part
    withoutScheme.split('.').some((label) => label === '' || /^\.+$/.test(label)) ||
    // Must contain at least one letter or digit (not purely dots/hyphens)
    !/[a-z0-9]/.test(withoutScheme)
  ) {
    throw new Error(
      `VirusTotal provider received an unsanitizable domain: ${JSON.stringify(input)}`,
    );
  }
  return withoutScheme;
}

/**
 * Real IDomainReputationProvider backed by VirusTotal's v3 `/domains/{domain}`
 * endpoint. Inactive unless VIRUSTOTAL_API_KEY is set — see integrations/
 * domainReputation.provider.ts's getDomainReputationProvider() for the switch,
 * and docs/architecture.md for the full configuration story. The domain is
 * embedded as a URL path segment (never a query parameter or host) and is
 * sanitized to printable ASCII hostname chars only before that, so this
 * cannot be turned into a fetch against an arbitrary URL (no SSRF surface
 * beyond the fixed VirusTotal host).
 */
export class VirusTotalDomainProvider implements IDomainReputationProvider {
  readonly providerName = 'virustotal-domain';

  constructor(
    private readonly apiKey: string,
    private readonly timeoutMs: number = 5000,
  ) {}

  async check(domain: string): Promise<NormalizedReputationResult> {
    const sanitized = sanitizeDomain(domain);

    const url = `${VIRUSTOTAL_ENDPOINT}/${encodeURIComponent(sanitized)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: {
          'x-apikey': this.apiKey,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error(`VirusTotal request timed out after ${this.timeoutMs}ms`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }

    if (response.status === 404) {
      // Domain not yet indexed by VT — treat as unknown/clean with zero confidence.
      return {
        subject: sanitized,
        malicious: false,
        confidence: 0,
        categories: ['not-indexed'],
        provider: this.providerName,
        checkedAt: new Date(),
      };
    }

    if (response.status === 429) {
      throw new Error('VirusTotal rate limit exceeded');
    }
    if (!response.ok) {
      throw new Error(`VirusTotal request failed with status ${response.status}`);
    }

    const body = (await response.json()) as VirusTotalDomainResponse;
    const stats = body.data.attributes.last_analysis_stats;

    const totalVotes = stats.malicious + stats.suspicious + stats.harmless + stats.undetected;
    const maliciousFraction = totalVotes > 0 ? stats.malicious / totalVotes : 0;
    const isMalicious = maliciousFraction >= MALICIOUS_VOTE_FRACTION;

    // Confidence: 0-100 mapped from the malicious vote fraction, capped at 95
    // so no single provider ever claims 100% certainty.
    const confidence = Math.min(95, Math.round(maliciousFraction * 100));

    // Collect human-readable category labels from per-engine results
    const categories = body.data.attributes.categories
      ? [...new Set(Object.values(body.data.attributes.categories))]
      : isMalicious
        ? ['malicious']
        : [];

    return {
      subject: sanitized,
      malicious: isMalicious,
      confidence,
      categories,
      provider: this.providerName,
      checkedAt: new Date(),
    };
  }
}
