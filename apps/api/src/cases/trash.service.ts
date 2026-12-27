import { Injectable, Logger } from '@nestjs/common';
import {
  CLIENT_TYPE_LABEL,
  DOCUMENT_TYPE_LABEL,
  TRASH_DAYS,
  type TrashItem,
  type TrashResponse,
} from '@gaskiya/shared';
import { runAsFirm } from '../common/context/request-context.js';
import { currentMember } from '../common/context/current-member.js';
import { Errors } from '../common/http/app-error.js';
import { lockFirm } from '../prisma/prisma.factory.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { personRef, personSelect } from './case-summary.js';

const DAY = 864e5;
const purgeOn = (deletedAt: Date) => new Date(deletedAt.getTime() + TRASH_DAYS * DAY).toISOString();

/**
 * Trash (SPEC "Soft delete"): clients and cases stay restorable for 30 days, then the daily
 * `trash-purge` job deletes them for good. Documents and invoices join on their own build days.
 */
@Injectable()
export class TrashService {
  private readonly logger = new Logger(TrashService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async list(): Promise<TrashResponse> {
    const [clients, cases, documents] = await Promise.all([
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
          deletedAt: true,
          deletedById: true,
          case: { select: { title: true } },
        },
      }),
    ]);
    const names = await this.names([...clients, ...cases, ...documents].map((r) => r.deletedById));
    const item = (
      id: string,
      name: string,
      detail: string | null,
      deletedAt: Date,
      by: string | null,
    ): TrashItem => ({
      id,
      name,
      detail,
      deletedAt: deletedAt.toISOString(),
      deletedByName: by ? (names.get(by) ?? null) : null,
      purgeOn: purgeOn(deletedAt),
    });
    return {
      clients: clients.map((c) =>
        item(c.id, c.name, CLIENT_TYPE_LABEL[c.type], c.deletedAt!, c.deletedById),
      ),
      cases: cases.map((c) => item(c.id, c.title, c.suitNumber, c.deletedAt!, c.deletedById)),
      documents: documents.map((d) =>
        item(
          d.id,
          d.fileName,
          `${DOCUMENT_TYPE_LABEL[d.docType]} · ${d.case.title}`,
          d.deletedAt!,
          d.deletedById,
        ),
      ),
    };
  }

  async restoreClient(id: string): Promise<void> {
    const { count } = await this.prisma.db.client.updateMany({
      where: { id, deletedAt: { not: null } },
      data: { deletedAt: null, deletedById: null },
    });
    if (!count) throw Errors.notFound();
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
      await tx.client.updateMany({
        where: { id: c.clientId, deletedAt: { not: null } },
        data: { deletedAt: null, deletedById: null },
      });
      await tx.case.update({ where: { id }, data: { deletedAt: null, deletedById: null } });
    });
  }

  async restoreDocument(id: string): Promise<void> {
    const doc = await this.prisma.db.document.findFirst({
      where: { id, deletedAt: { not: null } },
      select: { case: { select: { deletedAt: true } } },
    });
    if (!doc) throw Errors.notFound();
    if (doc.case.deletedAt) throw Errors.conflict('Its case is in trash. Restore the case first.');
    await this.prisma.db.document.update({
      where: { id },
      data: { deletedAt: null, deletedById: null },
    });
  }

  /**
   * Deletes for good what has been in trash for 30 days. Idempotent: running it twice deletes
   * nothing more. Firms are found with the unscoped client; each firm's deletes then run under
   * that firm's scope. Cases go first, so their clients can follow.
   */
  async purge(now = new Date()): Promise<{ cases: number; clients: number; documents: number }> {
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
      ].map((r) => r.firmId),
    );
    let cases = 0;
    let clients = 0;
    let documents = 0;
    for (const firmId of firmIds) {
      await runAsFirm({ id: firmId }, async () => {
        // Files first: if storage fails, the rows stay and the retry tries again.
        const docs = await this.prisma.db.document.findMany({
          where: expiredDocs,
          select: { id: true, storageKey: true },
        });
        for (const d of docs) await this.storage.delete(d.storageKey);
        documents += (
          await this.prisma.db.document.deleteMany({ where: { id: { in: docs.map((d) => d.id) } } })
        ).count;
        cases += (await this.prisma.db.case.deleteMany({ where: expired })).count;
        // A client keeps waiting while any case (restored or still in trash) points at it.
        clients += (
          await this.prisma.db.client.deleteMany({ where: { ...expired, cases: { none: {} } } })
        ).count;
      });
    }
    if (cases || clients || documents)
      this.logger.log(
        `trash purge: ${documents} documents, ${cases} cases, ${clients} clients deleted`,
      );
    return { cases, clients, documents };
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
