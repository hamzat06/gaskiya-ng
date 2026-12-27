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
  type UpdateDocumentBody,
} from '@gaskiya/shared';
import type { z } from 'zod';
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
import { VirusScanService } from './virus-scan.service.js';

const documentSelect = {
  id: true,
  caseId: true,
  docType: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  uploadedById: true,
  uploadedByName: true,
  createdAt: true,
  scanStatus: true,
  text: { select: { status: true } },
} satisfies Prisma.DocumentSelect;

type DocumentRow = Prisma.DocumentGetPayload<{ select: typeof documentSelect }>;

type UpdateInput = z.output<typeof UpdateDocumentBody>;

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
    private readonly scanner: VirusScanService,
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
            scanStatus: this.scanner.enabled ? 'PENDING' : 'NOT_SCANNED',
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

    // Scanned first when scanning is on: text is only read from a clean file.
    const job = this.scanner.enabled ? 'scan-file' : 'extract-text';
    await this.queue
      .add(job, { firmId: me.firmId, documentId: row.id }, { jobId: `${job}-${row.id}` })
      .catch((e: Error) => this.logger.error(`could not queue ${job}: ${e.message}`));
    return toDocument(row, me);
  }

  /** Membership and case access are checked here; the link itself then works for 5 minutes. */
  async link(id: string, disposition: 'inline' | 'attachment'): Promise<DocumentLinkResponse> {
    const me = currentMember();
    const doc = await this.prisma.db.document.findFirst({
      where: { id, deletedAt: null, case: visibleCases(me) },
      select: { id: true, scanStatus: true },
    });
    if (!doc) throw Errors.notFound();
    if (doc.scanStatus === 'PENDING') {
      throw new AppError(
        'CONFLICT',
        409,
        'Still checking this file for viruses. Try again in a minute.',
      );
    }
    if (doc.scanStatus === 'INFECTED') {
      throw new AppError('CONFLICT', 409, 'This file was blocked: a virus was found in it.');
    }
    const { token, expiresAt } = createFileToken({ d: doc.id, f: me.firmId, x: disposition });
    return { path: `/files/${token}`, expiresAt: expiresAt.toISOString() };
  }

  /** Rename or change the type. The uploader and Admins; the extension always stays. */
  async update(id: string, body: UpdateInput): Promise<CaseDocument> {
    const me = currentMember();
    const doc = await this.prisma.db.document.findFirst({
      where: { id, deletedAt: null, case: visibleCases(me) },
      select: { fileName: true, uploadedById: true },
    });
    if (!doc) throw Errors.notFound();
    if (!me.isAdmin && doc.uploadedById !== me.userId) {
      throw new AppError(
        'FORBIDDEN',
        403,
        'Only the person who uploaded it or an Admin can change this document.',
      );
    }
    const data: Prisma.DocumentUpdateInput = {};
    if (body.docType) data.docType = body.docType;
    if (body.fileName !== undefined) data.fileName = renamed(doc.fileName, body.fileName);
    const row = await this.prisma.db.document.update({
      where: { id },
      data,
      select: documentSelect,
    });
    return toDocument(row, me);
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
    scanStatus: d.scanStatus,
    canTrash: me.isAdmin,
    canEdit: me.isAdmin || d.uploadedById === me.userId,
  };
}

/** A new name with the file's own extension kept ("Brief" or "Brief.pdf" → "Brief.pdf"). */
export function renamed(current: string, wanted: string): string {
  // Every stored name has an extension (cleanFileName at upload).
  const ext = current.slice(current.lastIndexOf('.') + 1);
  let stem = wanted.trim();
  if (stem.toLowerCase().endsWith(`.${ext.toLowerCase()}`)) stem = stem.slice(0, -(ext.length + 1));
  return cleanFileName(`${stem}.${ext}`, ext);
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
