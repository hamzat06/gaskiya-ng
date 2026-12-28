import { type AuthorLabel, asStored, authorLabels } from '../common/author-labels.js';
import { Injectable } from '@nestjs/common';
import {
  type CaseNote,
  type CaseNotesResponse,
  EDIT_WINDOW_HOURS,
  NoteBody,
} from '@gaskiya/shared';
import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { auditFirm } from '../audit/audit.js';
import { visibleCases } from '../cases/case-access.js';
import { type CurrentMember, currentMember } from '../common/context/current-member.js';
import { AppError, Errors } from '../common/http/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';

type NoteInput = z.output<typeof NoteBody>;

const noteSelect = {
  id: true,
  caseId: true,
  body: true,
  authorId: true,
  authorName: true,
  isSystem: true,
  hearingId: true,
  createdAt: true,
  editedAt: true,
} satisfies Prisma.CaseNoteSelect;

type NoteRow = Prisma.CaseNoteGetPayload<{ select: typeof noteSelect }>;

const WINDOW_MS = EDIT_WINDOW_HOURS * 3600_000;

/**
 * Case notes (SPEC "Case notes"): internal, newest first, author and time kept. Authors edit their
 * own note for 24 hours. Decision 2: notes can't be deleted in Phase 1. Automatic outcome notes
 * change only through an outcome correction.
 */
@Injectable()
export class NotesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(caseId: string): Promise<CaseNotesResponse> {
    const me = currentMember();
    await this.findCase(me, caseId);
    const rows = await this.prisma.db.caseNote.findMany({
      where: { caseId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: noteSelect,
    });
    const now = Date.now();
    const label = await authorLabels(
      this.prisma.db,
      rows.map((n) => n.authorId),
    );
    return { notes: rows.map((n) => toNote(n, me, now, label)) };
  }

  async create(caseId: string, body: NoteInput): Promise<CaseNote> {
    const me = currentMember();
    await this.findCase(me, caseId);
    const row = await this.prisma.db.$transaction(async (tx) => {
      const row = await tx.caseNote.create({
        data: {
          firmId: me.firmId,
          caseId,
          authorId: me.userId,
          authorName: me.userName,
          body: body.body,
        },
        select: noteSelect,
      });
      // "Recently updated cases" on the dashboard.
      await tx.case.update({
        where: { id: caseId },
        data: { updatedAt: new Date() },
        select: { id: true },
      });
      await auditFirm(tx, {
        action: 'note.created',
        entity: 'note',
        entityId: row.id,
        changes: { caseId },
      });
      return row;
    });
    return toNote(row, me, Date.now());
  }

  async update(id: string, body: NoteInput): Promise<CaseNote> {
    const me = currentMember();
    const note = await this.prisma.db.caseNote.findFirst({
      where: { id, case: visibleCases(me) },
      select: noteSelect,
    });
    if (!note) throw Errors.notFound();
    if (note.isSystem || note.authorId !== me.userId)
      throw new AppError('FORBIDDEN', 403, 'You can only edit notes you wrote.');
    const now = new Date();
    if (now.getTime() - note.createdAt.getTime() >= WINDOW_MS)
      throw Errors.conflict('Notes can only be edited for 24 hours after they are written.');
    const row = await this.prisma.db.$transaction(async (tx) => {
      const row = await tx.caseNote.update({
        where: { id },
        data: { body: body.body, editedAt: now },
        select: noteSelect,
      });
      await auditFirm(tx, { action: 'note.edited', entity: 'note', entityId: id });
      return row;
    });
    return toNote(row, me, now.getTime());
  }

  private async findCase(me: CurrentMember, caseId: string) {
    const c = await this.prisma.db.case.findFirst({
      where: { id: caseId, ...visibleCases(me) },
      select: { id: true },
    });
    if (!c) throw Errors.notFound();
  }
}

function toNote(
  n: NoteRow,
  me: { userId: string; canWrite: boolean },
  now: number,
  label: AuthorLabel = asStored,
): CaseNote {
  return {
    id: n.id,
    caseId: n.caseId,
    body: n.body,
    authorName: n.isSystem ? n.authorName : label(n.authorId, n.authorName),
    isSystem: n.isSystem,
    hearingId: n.hearingId,
    createdAt: n.createdAt.toISOString(),
    editedAt: n.editedAt?.toISOString() ?? null,
    canEdit:
      me.canWrite &&
      !n.isSystem &&
      n.authorId === me.userId &&
      now - n.createdAt.getTime() < WINDOW_MS,
  };
}
