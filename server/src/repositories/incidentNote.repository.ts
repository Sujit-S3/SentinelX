import type { IncidentNote } from '@prisma/client';
import { prisma } from './prismaClient';

export interface CreateIncidentNoteInput {
  incidentId: string;
  authorId: string;
  note: string;
}

/**
 * Notes are append-only investigation records — deliberately no
 * update/delete method exists here. See docs/architecture.md's "Alert
 * Management & Incident Response": editing/deleting a note isn't part of
 * this phase's product design, and the schema/repository simply don't
 * expose a way to do it, rather than exposing one and relying on the
 * service layer to refuse.
 */
export const incidentNoteRepository = {
  create(data: CreateIncidentNoteInput): Promise<IncidentNote> {
    return prisma.incidentNote.create({ data });
  },
};
