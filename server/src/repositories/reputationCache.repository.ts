import type { Prisma, ReputationCache, ReputationSubjectType } from '@prisma/client';
import { prisma } from './prismaClient';

export interface UpsertReputationCacheInput {
  subject: string;
  subjectType: ReputationSubjectType;
  score: number;
  category: string;
  provider: string;
  raw: Prisma.InputJsonValue;
  expiresAt: Date;
}

export const reputationCacheRepository = {
  /** Null both when nothing is cached and when the cached row has expired —
   *  callers can't tell the difference and don't need to; either way it's
   *  "go check the provider." */
  async findFresh(
    subject: string,
    subjectType: ReputationSubjectType,
  ): Promise<ReputationCache | null> {
    const cached = await prisma.reputationCache.findUnique({
      where: { subject_subjectType: { subject, subjectType } },
    });
    if (!cached || cached.expiresAt <= new Date()) return null;
    return cached;
  },

  upsert(data: UpsertReputationCacheInput): Promise<ReputationCache> {
    return prisma.reputationCache.upsert({
      where: { subject_subjectType: { subject: data.subject, subjectType: data.subjectType } },
      create: {
        subject: data.subject,
        subjectType: data.subjectType,
        score: data.score,
        category: data.category,
        provider: data.provider,
        raw: data.raw,
        expiresAt: data.expiresAt,
      },
      update: {
        score: data.score,
        category: data.category,
        provider: data.provider,
        raw: data.raw,
        checkedAt: new Date(),
        expiresAt: data.expiresAt,
      },
    });
  },
};
