/**
 * Adapter interfaces for external threat-intelligence sources. Phase 5 ships
 * only deterministic mock implementations (see the sibling *.provider.ts
 * files) — a real provider (AbuseIPDB, VirusTotal, ip-api.com, ...) plugs in
 * later purely by implementing these interfaces, no call-site changes.
 */

export interface NormalizedReputationResult {
  subject: string;
  malicious: boolean;
  /** 0-100. How confident the provider is in `malicious`, not a severity. */
  confidence: number;
  categories: string[];
  provider: string;
  checkedAt: Date;
}

export interface IIpReputationProvider {
  readonly providerName: string;
  check(ip: string): Promise<NormalizedReputationResult>;
}

export interface IDomainReputationProvider {
  readonly providerName: string;
  check(domain: string): Promise<NormalizedReputationResult>;
}

export interface GeoLocation {
  latitude: number;
  longitude: number;
  country: string | null;
  city: string | null;
}

export interface IGeoLocationProvider {
  readonly providerName: string;
  /** Returns null when the IP can't be resolved (e.g. private/reserved
   *  ranges) — callers must treat that as "no evidence", never as a
   *  location of (0, 0) or similar. */
  locate(ip: string): Promise<GeoLocation | null>;
}
