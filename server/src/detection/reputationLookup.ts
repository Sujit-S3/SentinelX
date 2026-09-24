import type { ReputationSubjectType } from '@prisma/client';
import { config } from '../config';
import type { NormalizedReputationResult } from '../integrations/types';
import { reputationCacheRepository } from '../repositories/reputationCache.repository';
import { logger } from '../utils/logger';

export interface ReputationLookupResult {
  malicious: boolean;
  confidence: number;
  categories: string[];
  provider: string;
  fromCache: boolean;
}

/** Shape we write into ReputationCache.raw — read back verbatim on a cache
 *  hit. Safe to cast directly: this codebase is the only writer. */
interface StoredReputationRaw {
  malicious: boolean;
  confidence: number;
  categories: string[];
}

/**
 * Cache-then-provider lookup shared by the IP and domain reputation
 * detectors. A cache WRITE failure is logged and swallowed rather than
 * propagated — the check result itself (from the provider) is still valid
 * evidence even if persisting it to ReputationCache fails, so a caching
 * hiccup must not turn into a lost detection. A provider failure, by
 * contrast, is NOT caught here — callers must treat that as
 * `provider_unavailable`, never as an absence of reputation.
 */
export async function lookupReputation(
  subject: string,
  subjectType: ReputationSubjectType,
  check: (subject: string) => Promise<NormalizedReputationResult>,
): Promise<ReputationLookupResult> {
  const cached = await reputationCacheRepository.findFresh(subject, subjectType);
  if (cached) {
    const raw = cached.raw as unknown as StoredReputationRaw;
    return {
      malicious: raw.malicious,
      confidence: raw.confidence,
      categories: raw.categories,
      provider: cached.provider,
      fromCache: true,
    };
  }

  const result = await check(subject);

  try {
    await reputationCacheRepository.upsert({
      subject,
      subjectType,
      score: result.confidence,
      category: result.malicious ? 'malicious' : 'benign',
      provider: result.provider,
      raw: {
        malicious: result.malicious,
        confidence: result.confidence,
        categories: result.categories,
      },
      expiresAt: new Date(Date.now() + config.detection.reputation.cacheTtlSeconds * 1000),
    });
  } catch (err) {
    logger.error({ err, subject, subjectType }, 'Failed to cache reputation lookup result');
  }

  return {
    malicious: result.malicious,
    confidence: result.confidence,
    categories: result.categories,
    provider: result.provider,
    fromCache: false,
  };
}
