import { randomUUID } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import {
  type CaseDocument,
  type CaseDocumentsResponse,
  DOCUMENT_TYPE_LABEL,
  type DocumentLinkResponse,
  type DocumentType,
  formatBytes,
  MAX_UPLOAD_BYTES,
  type StorageUsage,
  storageLimit,
} from '@gaskiya/shared';
import type { Queue } from 'bullmq';
import type { Prisma } from '../../generated/prisma/client.js';
import { visibleCases } from '../cases/case-access.js';
import { type CurrentMember, currentMember } from '../common/context/current-member.js';
import { AppError, Errors } from '../common/http/app-error.js';
import { QUEUES } from '../jobs/queues.js';
import { lockFirm, type ScopedTx } from '../prisma/prisma.factory.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { checkFile } from './file-check.js';
import { createFileToken } from './file-links.js';

const documentSelect = {
  id: true,
  caseId: true,
  docType: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  uploadedByName: true,
  createdAt: true,
  text: { select: { status: true } },
} satisfies Prisma.DocumentSelect;

type DocumentRow = Prisma.DocumentGetPayload<{ select: typeof documentSelect }>;

export interface UploadedFile {
  originalname: string;
  size: number;
  buffer: Buffer;
}

export const fileTooBig = () =>
  new AppError('VALIDATION', 413, `Files can be up to ${formatBytes(MAX_UPLOAD_BYTES)}.`, {
    file: [`Files can be up to ${formatBytes(MAX_UPLOAD_BYTES)}.`],
  });

const badFile = () =>
  new AppError('VALIDATION', 400, 'This kind of file can’t be uploaded.', {
    file: ['Upload a PDF, Word, Excel or text file, or a photo (JPG, PNG or HEIC).'],
  });

/**
 * Documents (SPEC "Documents"). Files live in private storage; every read goes through the
 * document's case and `visibleCases`, so Lawyers and Staff only reach documents on cases they're
 * assigned to. Downloads are 5-minute signed links made only after those checks.
 */
@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    @InjectQueue(QUEUES.documents) private readonly queue: Queue,
  ) {}

  async list(caseId: string): Promise<CaseDocumentsResponse> {
    const me = currentMember();
    await this.findCase(this.prisma.db, me, caseId);
    const rows = await this.prisma.db.document.findMany({
      where: { caseId, deletedAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: documentSelect,
    });
    return { documents: rows.map((d) => toDocument(d, me)) };
  }

  async upload(
    caseId: string,
    docType: DocumentType,
    file: UploadedFile | undefined,
  ): Promise<CaseDocument> {
    const me = currentMember();
    if (!file || !file.size)
      throw new AppError('VALIDATION', 400, 'Choose a file to upload.', {
        file: ['Choose a file to upload.'],
      });
    if (file.size > MAX_UPLOAD_BYTES) throw fileTooBig();
    await this.findCase(this.prisma.db, me, caseId);
    const checked = await checkFile(file.buffer, file.originalname);
    if (!checked) throw badFile();

    const fileName = cleanFileName(file.originalname, checked.ext);
    const storageKey = `${me.firmId}/${caseId}/${randomUUID()}`;
    await this.storage.put(storageKey, file.buffer, checked.mime);

    let row: DocumentRow;
    try {
      row = await this.prisma.db.$transaction(async (tx) => {
        // The lock serialises uploads, so two at once can't both squeeze under the limit.
        await lockFirm(tx, me.firmId);
        await this.findCase(tx, me, caseId);
        const limit = storageLimit(me.firm.plan, me.firm.subscriptionStatus);
        if (limit !== null) {
          const used = await usedBytes(tx);
          if (used + file.size > limit)
            throw new AppError(
              'STORAGE_LIMIT',
              403,
              `Your firm has used ${formatBytes(used)} of ${formatBytes(limit)}. Ask an Admin to free space in Trash or move to a bigger plan.`,
            );
        }
        const created = await tx.document.create({
          data: {
            firmId: me.firmId,
            caseId,
            docType,
            storageKey,
            fileName,
            mimeType: checked.mime,
            sizeBytes: BigInt(file.size),
            uploadedById: me.userId,
            uploadedByName: me.userName,
            text: { create: { status: 'PENDING' } },
          },
          select: documentSelect,
        });
        await tx.case.update({ where: { id: caseId }, data: { updatedAt: new Date() } });
        return created;
      });
    } catch (e) {
      await this.storage.delete(storageKey).catch(() => undefined);
      throw e;
    }

    await this.queue
      .add(
        'extract-text',
        { firmId: me.firmId, documentId: row.id },
        { jobId: `extract-${row.id}` },
      )
      .catch((e: Error) => this.logger.error(`could not queue text extraction: ${e.message}`));
    return toDocument(row, me);
  }

  /** Membership and case access are checked here; the link itself then works for 5 minutes. */
  async link(id: string, disposition: 'inline' | 'attachment'): Promise<DocumentLinkResponse> {
    const me = currentMember();
    const doc = await this.prisma.db.document.findFirst({
      where: { id, deletedAt: null, case: visibleCases(me) },
      select: { id: true },
    });
    if (!doc) throw Errors.notFound();
    const { token, expiresAt } = createFileToken({ d: doc.id, f: me.firmId, x: disposition });
    return { path: `/files/${token}`, expiresAt: expiresAt.toISOString() };
  }

  /** Admin only (route guard). */
  async trash(id: string): Promise<void> {
    const me = currentMember();
    const { count } = await this.prisma.db.document.updateMany({
      where: { id, deletedAt: null, case: { deletedAt: null } },
      data: { deletedAt: new Date(), deletedById: me.userId },
    });
    if (!count) throw Errors.notFound();
  }

  /** Settings → Storage (Admins). */
  async usage(): Promise<StorageUsage> {
    const me = currentMember();
    const [all, trash, byType] = await Promise.all([
      this.prisma.db.document.aggregate({ _sum: { sizeBytes: true }, _count: true }),
      this.prisma.db.document.aggregate({
        where: { OR: [{ deletedAt: { not: null } }, { case: { deletedAt: { not: null } } }] },
        _sum: { sizeBytes: true },
      }),
      this.prisma.db.document.groupBy({
        by: ['docType'],
        _sum: { sizeBytes: true },
        _count: true,
        orderBy: { docType: 'asc' },
      }),
    ]);
    return {
      usedBytes: Number(all._sum.sizeBytes ?? 0n),
      trashBytes: Number(trash._sum.sizeBytes ?? 0n),
      limitBytes: storageLimit(me.firm.plan, me.firm.subscriptionStatus),
      documents: all._count,
      byType: byType
        .map((t) => ({
          docType: t.docType,
          bytes: Number(t._sum.sizeBytes ?? 0n),
          count: t._count,
        }))
        .sort(
          (a, b) =>
            b.bytes - a.bytes ||
            DOCUMENT_TYPE_LABEL[a.docType].localeCompare(DOCUMENT_TYPE_LABEL[b.docType]),
        ),
    };
  }

  private async findCase(tx: ScopedTx, me: CurrentMember, caseId: string) {
    const c = await tx.case.findFirst({
      where: { id: caseId, ...visibleCases(me) },
      select: { id: true },
    });
    if (!c) throw Errors.notFound();
  }
}

/** Every stored file, trash included (decision 3). Call inside the firm lock. */
async function usedBytes(tx: ScopedTx): Promise<number> {
  const sum = await tx.document.aggregate({ _sum: { sizeBytes: true } });
  return Number(sum._sum.sizeBytes ?? 0n);
}

function toDocument(d: DocumentRow, me: CurrentMember): CaseDocument {
  return {
    id: d.id,
    caseId: d.caseId,
    docType: d.docType,
    fileName: d.fileName,
    mimeType: d.mimeType,
    sizeBytes: Number(d.sizeBytes),
    uploadedByName: d.uploadedByName,
    createdAt: d.createdAt.toISOString(),
    textStatus: d.text?.status ?? 'PENDING',
    canTrash: me.isAdmin,
  };
}

/** The name people see: no folders, no control characters, the right extension, a sane length. */
export function cleanFileName(name: string, ext: string): string {
  const base = (name.split(/[\\/]/).pop() ?? '')
    .replace(/["]/g, '')
    .replace(/\p{Cc}/gu, '')
    .trim();
  const stem = (base.replace(/\.[^.]*$/, '') || 'document').slice(0, 150);
  const want =
    ext === 'jpg' && /\.jpe?g$/i.test(base) ? base.slice(base.lastIndexOf('.') + 1) : ext;
  return `${stem}.${want}`;
}
