import { Injectable, Logger } from '@nestjs/common';
import {
  CLIENT_TYPE_LABEL,
  DOCUMENT_TYPE_LABEL,
  formatAmount,
  TRASH_DAYS,
  type TrashDeleteResult,
  type TrashItem,
  type TrashResponse,
} from '@gaskiya/shared';
import { auditFirm } from '../audit/audit.js';
import { runAsFirm } from '../common/context/request-context.js';
import { currentMember } from '../common/context/current-member.js';
import { AppError, Errors } from '../common/http/app-error.js';
import { rearmStorageWarning } from '../documents/storage-limits.js';
import { lockFirm } from '../prisma/prisma.factory.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { personRef, personSelect } from './case-summary.js';

const DAY = 864e5;
const purgeOn = (deletedAt: Date) => new Date(deletedAt.getTime() + TRASH_DAYS * DAY).toISOString();

/**
 * Trash (SPEC "Soft delete"): clients and cases stay restorable for 30 days, then the daily
 * `trash-purge` job deletes them for good. Documents and draft invoices too.
 */
@Injectable()
export class TrashService {
  private readonly logger = new Logger(TrashService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async list(): Promise<TrashResponse> {
    const [clients, cases, documents, invoices] = await Promise.all([
      this.prisma.db.client.findMany({
        where: { deletedAt: { not: null } },
        orderBy: { deletedAt: 'desc' },
        select: { id: true, name: true, type: true, deletedAt: true, deletedById: true },
      }),
      this.prisma.db.case.findMany({
        where: { deletedAt: { not: null } },
        orderBy: { deletedAt: 'desc' },
        select: { id: true, title: true, suitNumber: true, deletedAt: true, deletedById: true },
      }),
      // Documents trashed on their own. A trashed case's documents come back with the case.
      this.prisma.db.document.findMany({
        where: { deletedAt: { not: null }, case: { deletedAt: null } },
        orderBy: { deletedAt: 'desc' },
        select: {
          id: true,
          fileName: true,
          docType: true,
          sizeBytes: true,
          deletedAt: true,
          deletedById: true,
          case: { select: { title: true } },
        },
      }),
      this.prisma.db.invoice.findMany({
        where: { deletedAt: { not: null } },
        orderBy: { deletedAt: 'desc' },
        select: {
          id: true,
          totalKobo: true,
          deletedAt: true,
          deletedById: true,
          client: { select: { name: true } },
        },
      }),
    ]);
    const names = await this.names(
      [...clients, ...cases, ...documents, ...invoices].map((r) => r.deletedById),
    );
    // Each trashed case's files (every one of its documents, trashed on their own or not).
    const caseFiles = new Map(
      (cases.length
        ? await this.prisma.db.document.groupBy({
            by: ['caseId'],
            where: { caseId: { in: cases.map((c) => c.id) } },
            _sum: { sizeBytes: true },
          })
        : []
      ).map((r) => [r.caseId, Number(r._sum.sizeBytes ?? 0n)]),
    );
    const item = (
      id: string,
      name: string,
      detail: string | null,
      deletedAt: Date,
      by: string | null,
      sizeBytes: number | null = null,
    ): TrashItem => ({
      id,
      name,
      detail,
      deletedAt: deletedAt.toISOString(),
      deletedByName: by ? (names.get(by) ?? null) : null,
      purgeOn: purgeOn(deletedAt),
      sizeBytes,
    });
    return {
      clients: clients.map((c) =>
        item(c.id, c.name, CLIENT_TYPE_LABEL[c.type], c.deletedAt!, c.deletedById),
      ),
      cases: cases.map((c) =>
        item(c.id, c.title, c.suitNumber, c.deletedAt!, c.deletedById, caseFiles.get(c.id) ?? 0),
      ),
      documents: documents.map((d) =>
        item(
          d.id,
          d.fileName,
          `${DOCUMENT_TYPE_LABEL[d.docType]} · ${d.case.title}`,
          d.deletedAt!,
          d.deletedById,
          Number(d.sizeBytes),
        ),
      ),
      invoices: invoices.map((i) =>
        item(
          i.id,
          `Draft invoice for ${i.client.name}`,
          formatAmount(Number(i.totalKobo)),
          i.deletedAt!,
          i.deletedById,
        ),
      ),
      documentBytes: documents.reduce((t, d) => t + Number(d.sizeBytes), 0),
      caseFileBytes: [...caseFiles.values()].reduce((t, b) => t + b, 0),
    };
  }

  /** "Delete forever": one document in Trash (trashed on its own), now. Admins (route guard). */
  async deleteDocument(id: string): Promise<TrashDeleteResult> {
    const result = await this.deleteDocuments({ id });
    if (!result.documents) throw Errors.notFound();
    return result;
  }

  /**
   * "Empty Trash": every document in Trash, now. Documents only: cases, clients and draft
   * invoices stay for their 30 days. A trashed case's files aren't listed on their own (they
   * come back with the case), so they stay too.
   */
  emptyDocuments(): Promise<TrashDeleteResult> {
    return this.deleteDocuments({});
  }

  /**
   * Files first, then rows (as the purge): if storage fails, nothing is deleted from the
   * database and the person can try again; a file already gone counts as deleted. Audited with
   * counts and sizes only, never file names.
   */
  private async deleteDocuments(where: { id?: string }): Promise<TrashDeleteResult> {
    const me = currentMember();
    const inTrash = { ...where, deletedAt: { not: null }, case: { deletedAt: null } };
    const docs = await this.prisma.db.document.findMany({
      where: inTrash,
      select: { id: true, storageKey: true, sizeBytes: true },
    });
    if (!docs.length) return { documents: 0, bytes: 0 };
    try {
      for (const d of docs) await this.storage.delete(d.storageKey);
    } catch (e) {
      this.logger.error(`delete forever: storage failed: ${(e as Error).message}`);
      throw new AppError(
        'INTERNAL',
        503,
        'Could not delete the files just now. Nothing was deleted: try again in a minute.',
      );
    }
    return this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, me.firmId);
      // Only what is still in Trash: a document restored meanwhile is kept (its file is gone,
      // so it's deleted too rather than left pointing at nothing).
      const ids = docs.map((d) => d.id);
      const { count } = await tx.document.deleteMany({ where: { id: { in: ids } } });
      const bytes = docs.reduce((t, d) => t + Number(d.sizeBytes), 0);
      await auditFirm(tx, {
        action: where.id ? 'document.deleted_forever' : 'trash.emptied',
        entity: where.id ? 'document' : 'trash',
        ...(where.id ? { entityId: where.id } : {}),
        changes: { documents: count, bytes },
      });
      await rearmStorageWarning(tx);
      return { documents: count, bytes };
    });
  }

  async restoreInvoice(id: string): Promise<void> {
    const inv = await this.prisma.db.invoice.findFirst({
      where: { id, deletedAt: { not: null } },
      select: { client: { select: { deletedAt: true } } },
    });
    if (!inv) throw Errors.notFound();
    if (inv.client.deletedAt)
      throw Errors.conflict('Its client is in trash. Restore the client first.');
    await this.prisma.db.$transaction(async (tx) => {
      await tx.invoice.update({ where: { id }, data: { deletedAt: null, deletedById: null } });
      await auditFirm(tx, { action: 'invoice.restored', entity: 'invoice', entityId: id });
    });
  }

  async restoreClient(id: string): Promise<void> {
    await this.prisma.db.$transaction(async (tx) => {
      const { count } = await tx.client.updateMany({
        where: { id, deletedAt: { not: null } },
        data: { deletedAt: null, deletedById: null },
      });
      if (!count) throw Errors.notFound();
      await auditFirm(tx, { action: 'client.restored', entity: 'client', entityId: id });
    });
  }

  /** Restoring a case whose client is in trash restores the client too (decision 4). */
  async restoreCase(id: string): Promise<void> {
    const me = currentMember();
    await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, me.firmId);
      const c = await tx.case.findFirst({
        where: { id, deletedAt: { not: null } },
        select: { clientId: true },
      });
      if (!c) throw Errors.notFound();
      const client = await tx.client.updateMany({
        where: { id: c.clientId, deletedAt: { not: null } },
        data: { deletedAt: null, deletedById: null },
      });
      await tx.case.update({ where: { id }, data: { deletedAt: null, deletedById: null } });
      await auditFirm(tx, { action: 'case.restored', entity: 'case', entityId: id });
      if (client.count)
        await auditFirm(tx, {
          action: 'client.restored',
          entity: 'client',
          entityId: c.clientId,
          changes: { withCase: id },
        });
    });
  }

  async restoreDocument(id: string): Promise<void> {
    const doc = await this.prisma.db.document.findFirst({
      where: { id, deletedAt: { not: null } },
      select: { case: { select: { deletedAt: true } } },
    });
    if (!doc) throw Errors.notFound();
    if (doc.case.deletedAt) throw Errors.conflict('Its case is in trash. Restore the case first.');
    await this.prisma.db.$transaction(async (tx) => {
      await tx.document.update({ where: { id }, data: { deletedAt: null, deletedById: null } });
      await auditFirm(tx, { action: 'document.restored', entity: 'document', entityId: id });
    });
  }

  /**
   * Deletes for good what has been in trash for 30 days. Idempotent: running it twice deletes
   * nothing more. Firms are found with the unscoped client; each firm's deletes then run under
   * that firm's scope. Cases go first, so their clients can follow.
   */
  async purge(
    now = new Date(),
  ): Promise<{ cases: number; clients: number; documents: number; invoices: number }> {
    const cutoff = new Date(now.getTime() - TRASH_DAYS * DAY);
    const expired = { deletedAt: { lt: cutoff } };
    // A document goes when it, or its case, has been in trash for 30 days.
    const expiredDocs = { OR: [expired, { case: expired }] };
    const firmIds = new Set(
      [
        ...(await this.prisma.unscoped.document.findMany({
          where: expiredDocs,
          distinct: ['firmId'],
          select: { firmId: true },
        })),
        ...(await this.prisma.unscoped.case.findMany({
          where: expired,
          distinct: ['firmId'],
          select: { firmId: true },
        })),
        ...(await this.prisma.unscoped.client.findMany({
          where: expired,
          distinct: ['firmId'],
          select: { firmId: true },
        })),
        ...(await this.prisma.unscoped.invoice.findMany({
          where: expired,
          distinct: ['firmId'],
          select: { firmId: true },
        })),
      ].map((r) => r.firmId),
    );
    let cases = 0;
    let clients = 0;
    let documents = 0;
    let invoices = 0;
    for (const firmId of firmIds) {
      await runAsFirm({ id: firmId }, async () => {
        // Files first: if storage fails, the rows stay and the retry tries again.
        const docs = await this.prisma.db.document.findMany({
          where: expiredDocs,
          select: { id: true, storageKey: true },
        });
        for (const d of docs) await this.storage.delete(d.storageKey);
        await this.prisma.db.$transaction(async (tx) => {
          const docIds = docs.map((d) => d.id);
          const caseIds = (await tx.case.findMany({ where: expired, select: { id: true } })).map(
            (c) => c.id,
          );
          const d = (await tx.document.deleteMany({ where: { id: { in: docIds } } })).count;
          // Only drafts are ever trashed; their items go with them.
          const invoiceIds = (
            await tx.invoice.findMany({
              where: { ...expired, status: 'DRAFT' },
              select: { id: true },
            })
          ).map((x) => x.id);
          const v = (await tx.invoice.deleteMany({ where: { id: { in: invoiceIds } } })).count;
          // Invoices outlive their case: they keep the case title they were written with.
          await tx.invoice.updateMany({
            where: { caseId: { in: caseIds } },
            data: { caseId: null },
          });
          const c = (await tx.case.deleteMany({ where: { id: { in: caseIds } } })).count;
          // A client keeps waiting while any case (restored or still in trash) points at it, and
          // stays for good once invoiced: invoices are the firm's financial records.
          const clientIds = (
            await tx.client.findMany({
              where: { ...expired, cases: { none: {} }, invoices: { none: {} } },
              select: { id: true },
            })
          ).map((x) => x.id);
          const k = (await tx.client.deleteMany({ where: { id: { in: clientIds } } })).count;
          documents += d;
          cases += c;
          clients += k;
          invoices += v;
          // Files gone (a document or a case's): the storage warnings can fire again.
          if (d || c) await rearmStorageWarning(tx);
          if (d || c || k || v)
            await auditFirm(tx, {
              action: 'trash.purged',
              entity: 'trash',
              changes: {
                documents: docIds,
                cases: caseIds,
                clients: clientIds,
                invoices: invoiceIds,
              },
            });
        });
      });
    }
    if (cases || clients || documents || invoices)
      this.logger.log(
        `trash purge: ${documents} documents, ${cases} cases, ${clients} clients, ${invoices} draft invoices deleted`,
      );
    return { cases, clients, documents, invoices };
  }

  private async names(userIds: (string | null)[]): Promise<Map<string, string>> {
    const ids = [...new Set(userIds.filter((x): x is string => !!x))];
    if (!ids.length) return new Map();
    const rows = await this.prisma.db.membership.findMany({
      where: { userId: { in: ids } },
      select: { ...personSelect, userId: true },
    });
    return new Map(rows.map((m) => [m.userId, personRef(m).name]));
  }
}
