import { type AuthorLabel, asStored, authorLabels } from '../common/author-labels.js';
import { auditFirm } from '../audit/audit.js';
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
  type UpdateDocumentBody,
} from '@gaskiya/shared';
import type { z } from 'zod';
import type { Queue } from 'bullmq';
import type { Prisma } from '../../generated/prisma/client.js';
import { visibleCases } from '../cases/case-access.js';
import { type CurrentMember, currentMember } from '../common/context/current-member.js';
import { AppError, Errors } from '../common/http/app-error.js';
import { QUEUES } from '../jobs/queues.js';
import { firmUrl } from '../common/urls.js';
import { storageWarningTemplate } from '../notifications/email.templates.js';
import { EmailService } from '../notifications/email.service.js';
import { lockFirm, type ScopedTx } from '../prisma/prisma.factory.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { checkFile } from './file-check.js';
import { createFileToken } from './file-links.js';
import { firmStorageLimit, usedBytes, warnLevel } from './storage-limits.js';
import { clearUpload, recordUpload } from '../storage/pending-uploads.js';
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

/** An upload, written to a temporary file by multer (never held in memory). */
export interface UploadedFile {
  originalname: string;
  size: number;
  path: string;
}

export const fileTooBig = () =>
  new AppError('VALIDATION', 413, `Files can be up to ${formatBytes(MAX_UPLOAD_BYTES)}.`, {
    file: [`Files can be up to ${formatBytes(MAX_UPLOAD_BYTES)}.`],
  });

const badFile = () =>
  new AppError('VALIDATION', 400, 'This kind of file can’t be uploaded.', {
    file: ['Upload a PDF, Word, Excel or text file, or a photo (JPG, PNG or HEIC).'],
  });

interface StorageWarning {
  level: number;
  used: number;
  limit: number;
  firmName: string;
}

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
    private readonly email: EmailService,
    @InjectQueue(QUEUES.documents) private readonly queue: Queue,
  ) {}

  async list(caseId: string): Promise<CaseDocumentsResponse> {
    const me = currentMember();
    await this.findCase(this.prisma.db, me, caseId);
    const [rows, used] = await Promise.all([
      this.prisma.db.document.findMany({
        where: { caseId, deletedAt: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: documentSelect,
      }),
      usedBytes(this.prisma.db),
    ]);
    const label = await authorLabels(
      this.prisma.db,
      rows.map((d) => d.uploadedById),
    );
    return {
      documents: rows.map((d) => toDocument(d, me, label)),
      // The firm's total only (no file names or cases): shown above the upload area.
      storage: {
        usedBytes: used,
        limitBytes: await firmStorageLimit(this.prisma.db, me.firm),
      },
    };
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
    const checked = await checkFile(file.path, file.originalname);
    if (!checked) throw badFile();

    const fileName = cleanFileName(file.originalname, checked.ext);
    const storageKey = `${me.firmId}/${caseId}/${randomUUID()}`;
    await recordUpload(this.prisma.db, me.firmId, storageKey, 'DOCUMENT');
    await this.storage.putFile(storageKey, file.path, checked.mime);

    let row: DocumentRow;
    let warn: StorageWarning | null = null;
    try {
      row = await this.prisma.db.$transaction(async (tx) => {
        // The lock serialises uploads, so two at once can't both squeeze under the limit.
        await lockFirm(tx, me.firmId);
        await this.findCase(tx, me, caseId);
        const limit = await firmStorageLimit(tx, me.firm);
        if (limit !== null) {
          const used = await usedBytes(tx);
          if (used + file.size > limit)
            throw new AppError(
              'STORAGE_LIMIT',
              403,
              me.isAdmin
                ? `Your firm has used ${formatBytes(used)} of ${formatBytes(limit)}. Free space by deleting documents for good in Trash, or add storage: a bigger plan or a storage pack.`
                : `Your firm has used ${formatBytes(used)} of ${formatBytes(limit)}. Ask an Admin to free space (delete documents for good in Trash) or add storage.`,
            );
          warn = await this.storageWarning(tx, used + file.size, limit);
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
        await clearUpload(tx, storageKey);
        await auditFirm(tx, {
          action: 'document.uploaded',
          entity: 'document',
          entityId: created.id,
          changes: { caseId, docType, sizeBytes: file.size },
        });
        return created;
      });
    } catch (e) {
      // Not saved: the file goes (retried if storage fails); the intent goes with it, or stays
      // for the storage check when the delete had to be retried.
      await this.storage.delete(storageKey).then(
        () => clearUpload(this.prisma.db, storageKey),
        () => this.storage.deleteOrRetry(storageKey),
      );
      throw e;
    }

    if (warn) await this.warnAdmins(me, warn, row.id);

    // Scanned first when scanning is on: text is only read from a clean file.
    const job = this.scanner.enabled ? 'scan-file' : 'extract-text';
    await this.queue
      .add(job, { firmId: me.firmId, documentId: row.id }, { jobId: `${job}-${row.id}` })
      .catch((e: Error) => this.logger.error(`could not queue ${job}: ${e.message}`));
    return toDocument(row, me);
  }

  /**
   * Inside the upload's lock: works out the warning level (0, 80 or 95 %) and stores it. Returns
   * the level only when it went up, so each threshold emails once until use drops below it again.
   */
  private async storageWarning(tx: ScopedTx, used: number, limit: number) {
    const level = warnLevel(used, limit);
    const firm = await tx.firm.findFirstOrThrow({ select: { storageWarnLevel: true, name: true } });
    if (level === firm.storageWarnLevel) return null;
    await tx.firm.updateMany({ data: { storageWarnLevel: level } });
    return level > firm.storageWarnLevel ? { level, used, limit, firmName: firm.name } : null;
  }

  /** Every active Admin. Never blocks the upload: a failed email is logged and skipped. */
  private async warnAdmins(me: CurrentMember, w: StorageWarning, documentId: string) {
    try {
      const admins = await this.prisma.db.membership.findMany({
        where: {
          status: 'ACTIVE',
          role: 'ADMIN',
          user: { status: 'ACTIVE', emailVerifiedAt: { not: null } },
        },
        select: { userId: true, user: { select: { email: true, fullName: true } } },
      });
      for (const a of admins) {
        if (!a.user.email) continue;
        await this.email.send({
          to: a.user.email,
          firmId: me.firmId,
          // The stored level already makes this once per rise; the key guards against double sends.
          dedupeKey: `storage-warn:${w.level}:${documentId}:${a.userId}`,
          email: storageWarningTemplate({
            name: a.user.fullName,
            firmName: w.firmName,
            level: w.level,
            used: formatBytes(w.used),
            limit: formatBytes(w.limit),
            trashUrl: firmUrl(me.firm.slug, '/trash'),
            storageUrl: firmUrl(me.firm.slug, '/settings/storage'),
            billingUrl: firmUrl(me.firm.slug, '/settings/billing'),
          }),
        });
      }
    } catch (e) {
      this.logger.error(`storage warning failed: ${(e as Error).message}`);
    }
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
    // Who opened or downloaded which file, and when.
    await auditFirm(this.prisma.db, {
      action: disposition === 'inline' ? 'document.viewed' : 'document.downloaded',
      entity: 'document',
      entityId: doc.id,
    });
    return { path: `/files/${token}`, expiresAt: expiresAt.toISOString() };
  }

  /** Rename or change the type. The uploader and Admins; the extension always stays. */
  async update(id: string, body: UpdateInput): Promise<CaseDocument> {
    const me = currentMember();
    const doc = await this.prisma.db.document.findFirst({
      where: { id, deletedAt: null, case: visibleCases(me) },
      select: { fileName: true, docType: true, uploadedById: true },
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
    const fields: string[] = [];
    if (data.fileName !== undefined && data.fileName !== doc.fileName) fields.push('fileName');
    if (data.docType && data.docType !== doc.docType) fields.push('docType');
    const row = await this.prisma.db.$transaction(async (tx) => {
      const row = await tx.document.update({ where: { id }, data, select: documentSelect });
      if (fields.length)
        await auditFirm(tx, {
          action: 'document.updated',
          entity: 'document',
          entityId: id,
          changes: {
            fields,
            ...(fields.includes('docType')
              ? { docType: { from: doc.docType, to: data.docType } }
              : {}),
          },
        });
      return row;
    });
    return toDocument(row, me);
  }

  /** Admin only (route guard). */
  async trash(id: string): Promise<void> {
    const me = currentMember();
    await this.prisma.db.$transaction(async (tx) => {
      const { count } = await tx.document.updateMany({
        where: { id, deletedAt: null, case: { deletedAt: null } },
        data: { deletedAt: new Date(), deletedById: me.userId },
      });
      if (!count) throw Errors.notFound();
      await auditFirm(tx, { action: 'document.trashed', entity: 'document', entityId: id });
    });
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
      limitBytes: await firmStorageLimit(this.prisma.db, me.firm),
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

function toDocument(
  d: DocumentRow,
  me: CurrentMember,
  label: AuthorLabel = asStored,
): CaseDocument {
  return {
    id: d.id,
    caseId: d.caseId,
    docType: d.docType,
    fileName: d.fileName,
    mimeType: d.mimeType,
    sizeBytes: Number(d.sizeBytes),
    uploadedByName: label(d.uploadedById, d.uploadedByName),
    createdAt: d.createdAt.toISOString(),
    textStatus: d.text?.status ?? 'PENDING',
    scanStatus: d.scanStatus,
    canTrash: me.canWrite && me.isAdmin,
    canEdit: me.canWrite && (me.isAdmin || d.uploadedById === me.userId),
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
