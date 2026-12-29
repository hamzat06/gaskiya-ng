import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import {
  CasesQuery,
  ClientsQuery,
  EXPORT_KEEP_HOURS,
  EXPORT_KIND_LABEL,
  EXPORT_NOTIFY_ROWS,
  type ExportAccess,
  type ExportKind,
  type ExportLinkResponse,
  ExportRequest,
  type ExportSummary,
  type ExportsResponse,
  formatDate,
  HearingsQuery,
  InvoicesQuery,
} from '@gaskiya/shared';
import { clearUpload, recordUpload } from '../storage/pending-uploads.js';
import type { Queue } from 'bullmq';
import type { z } from 'zod';
import { auditFirm } from '../audit/audit.js';
import { visibleCases } from '../cases/case-access.js';
import { CasesService } from '../cases/cases.service.js';
import { ClientsService } from '../clients/clients.service.js';
import { currentMember } from '../common/context/current-member.js';
import { runAsMember } from '../common/context/request-context.js';
import { AppError, Errors } from '../common/http/app-error.js';
import { firmUrl } from '../common/urls.js';
import { type DataExport } from '../../generated/prisma/client.js';
import { createFileToken } from '../documents/file-links.js';
import { HearingsService } from '../hearings/hearings.service.js';
import { invoiceAccess } from '../invoices/invoice-access.js';
import { InvoicesService } from '../invoices/invoices.service.js';
import { QUEUES } from '../jobs/queues.js';
import { exportNoticeTemplate } from '../notifications/email.templates.js';
import { EmailService } from '../notifications/email.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import {
  buildWorkbook,
  casesSheet,
  clientsSheet,
  documentsSheet,
  hearingsSheet,
  invoiceItemsSheet,
  invoicesSheet,
  membersSheet,
  notesSheet,
  partiesSheet,
  paymentsSheet,
  type SheetSpec,
} from './build-workbook.js';

export interface ExportJob {
  firmId: string;
  exportId: string;
}

const HOUR_MS = 3_600_000;
const OPEN = ['QUEUED', 'RUNNING'] as const;
const NOUN: Record<Exclude<ExportKind, 'EVERYTHING'>, [string, string]> = {
  CLIENTS: ['client', 'clients'],
  CASES: ['case', 'cases'],
  HEARINGS: ['hearing', 'hearings'],
  INVOICES: ['invoice', 'invoices'],
};
const NOT_YOURS = 'Your role can’t export this list.';
const GONE = 'You’re no longer a member of this firm, so the export was stopped.';

const toSummary = (e: DataExport): ExportSummary => ({
  id: e.id,
  kind: e.kind,
  status: e.status,
  progress: e.progress,
  rowCount: e.rowCount,
  fileName: e.fileName,
  error: e.error,
  createdAt: e.createdAt.toISOString(),
  finishedAt: e.finishedAt?.toISOString() ?? null,
  expiresAt: e.expiresAt.toISOString(),
});

/**
 * Excel exports (SPEC "Excel import and export", decided 29 Dec 2026). Every list exports as it
 * is filtered, limited to what the person can see; Admins can export everything. The file is
 * private, downloaded through a 5-minute link, and deleted after 24 hours.
 */
@Injectable()
export class ExportsService {
  private readonly logger = new Logger(ExportsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly email: EmailService,
    private readonly clients: ClientsService,
    private readonly cases: CasesService,
    private readonly hearings: HearingsService,
    private readonly invoices: InvoicesService,
    @InjectQueue(QUEUES.exports) private readonly queue: Queue,
  ) {}

  /** What the signed-in person may export. */
  async access(): Promise<ExportAccess> {
    const me = currentMember();
    const [firm, member] = await Promise.all([
      this.prisma.db.firm.findFirstOrThrow({
        select: { staffInvoices: true, lawyersExportClients: true },
      }),
      this.prisma.db.membership.findFirstOrThrow({
        where: { id: me.membershipId },
        select: { billingAccess: true },
      }),
    ]);
    return {
      clients: me.isAdmin || (me.role === 'LAWYER' && firm.lawyersExportClients),
      cases: true,
      hearings: true,
      invoices: invoiceAccess(me, firm, member) !== 'NONE',
      everything: me.isAdmin,
      lawyersExportClients: firm.lawyersExportClients,
    };
  }

  /** Admin setting: Lawyers can export the client list. Audited. */
  async setLawyersExportClients(on: boolean): Promise<ExportAccess> {
    await this.prisma.db.$transaction(async (tx) => {
      const firm = await tx.firm.findFirstOrThrow({
        select: { id: true, lawyersExportClients: true },
      });
      if (firm.lawyersExportClients === on) return;
      await tx.firm.update({ where: { id: firm.id }, data: { lawyersExportClients: on } });
      await auditFirm(tx, {
        action: on ? 'firm.lawyers_export_clients_on' : 'firm.lawyers_export_clients_off',
        entity: 'firm',
        entityId: firm.id,
      });
    });
    return this.access();
  }

  /** Starts an export. One at a time per person. Works while the firm is read-only. */
  async request(body: z.output<typeof ExportRequest>): Promise<ExportSummary> {
    const me = currentMember();
    const can = await this.access();
    const allowed = {
      CLIENTS: can.clients,
      CASES: can.cases,
      HEARINGS: can.hearings,
      INVOICES: can.invoices,
      EVERYTHING: can.everything,
    }[body.kind];
    if (!allowed)
      throw new AppError(
        'FORBIDDEN',
        403,
        body.kind === 'CLIENTS' && me.role === 'LAWYER'
          ? 'Only Admins can export the client list. An Admin can let Lawyers do it in Settings → Import and export.'
          : NOT_YOURS,
      );
    const firm = await this.prisma.db.firm.findFirstOrThrow({ select: { name: true } });
    const now = new Date();
    const fileName =
      `${firm.name} - ${EXPORT_KIND_LABEL[body.kind]} - ${formatDate(now).replace(/^\w+ /, '')}.xlsx`.replace(
        /[\\/:*?"<>|]/g,
        '-',
      );
    const row = await this.prisma.db.$transaction(async (tx) => {
      const open = await tx.dataExport.count({
        where: { membershipId: me.membershipId, status: { in: [...OPEN] } },
      });
      if (open)
        throw Errors.conflict(
          'Your last export is still being made. Download it, then start another.',
        );
      const created = await tx.dataExport.create({
        data: {
          firmId: me.firmId,
          kind: body.kind,
          filters: 'filters' in body && body.filters ? body.filters : undefined,
          fileName,
          requestedById: me.userId,
          requestedByName: me.userName,
          membershipId: me.membershipId,
          expiresAt: new Date(now.getTime() + EXPORT_KEEP_HOURS * HOUR_MS),
        },
      });
      await auditFirm(tx, {
        action: 'export.requested',
        entity: 'export',
        entityId: created.id,
        changes: { kind: body.kind },
      });
      return created;
    });
    await this.queue
      .add('build', { firmId: me.firmId, exportId: row.id } satisfies ExportJob, {
        jobId: `build-${row.id}`,
      })
      .catch((e: Error) => this.logger.error(`could not queue the export: ${e.message}`));
    return toSummary(row);
  }

  /** Your own exports from the last day, newest first. */
  async list(): Promise<ExportsResponse> {
    const me = currentMember();
    const rows = await this.prisma.db.dataExport.findMany({
      where: {
        membershipId: me.membershipId,
        createdAt: { gte: new Date(Date.now() - EXPORT_KEEP_HOURS * HOUR_MS) },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return { exports: rows.map(toSummary) };
  }

  async get(id: string): Promise<ExportSummary> {
    return toSummary(await this.mine(id));
  }

  /** A 5-minute link to your file. Audited. */
  async link(id: string): Promise<ExportLinkResponse> {
    const me = currentMember();
    const e = await this.mine(id);
    if (e.status !== 'READY' || !e.fileKey || e.expiresAt <= new Date())
      throw Errors.conflict(
        e.status === 'EXPIRED' || e.expiresAt <= new Date()
          ? `Exports are kept for ${EXPORT_KEEP_HOURS} hours. Export the list again.`
          : 'This export isn’t ready yet.',
      );
    const { token, expiresAt } = createFileToken({
      d: e.id,
      f: me.firmId,
      x: 'attachment',
      k: 'export',
    });
    await auditFirm(this.prisma.db, {
      action: 'export.downloaded',
      entity: 'export',
      entityId: e.id,
      changes: { kind: e.kind, rows: e.rowCount },
    });
    return { path: `/export-files/${token}`, expiresAt: expiresAt.toISOString() };
  }

  /** Only the person who asked for an export sees it: it holds what they can see. */
  private async mine(id: string): Promise<DataExport> {
    const me = currentMember();
    const e = await this.prisma.db.dataExport.findFirst({
      where: { id, membershipId: me.membershipId },
    });
    if (!e) throw Errors.notFound();
    return e;
  }

  // ───────────── The job ─────────────

  /**
   * Builds the file as the person who asked, with their access as it is now. Idempotent: only a
   * QUEUED or RUNNING export is built, and a finished one is never built again.
   */
  async runBuild(exportId: string): Promise<{ status: string }> {
    // Unscoped: the job starts with no firm; the row names its firm and member.
    const e = await this.prisma.unscoped.dataExport.findFirst({
      where: { id: exportId, status: { in: [...OPEN] } },
    });
    if (!e) return { status: 'not-open' };
    const member = await this.prisma.unscoped.membership.findFirst({
      where: { id: e.membershipId, firmId: e.firmId, status: 'ACTIVE' },
      select: {
        id: true,
        role: true,
        user: { select: { id: true, fullName: true, emailVerifiedAt: true, totpEnabledAt: true } },
        firm: { select: { id: true, slug: true, subscriptionStatus: true, plan: true } },
      },
    });
    if (!member) return this.fail(e.id, GONE);

    return runAsMember(
      {
        firm: {
          id: member.firm.id,
          slug: member.firm.slug,
          subscriptionStatus: member.firm.subscriptionStatus,
          plan: member.firm.plan,
        },
        user: {
          id: member.user.id,
          fullName: member.user.fullName,
          emailVerified: !!member.user.emailVerifiedAt,
          twoStepEnabled: !!member.user.totpEnabledAt,
        },
        membership: { id: member.id, role: member.role },
      },
      () => this.build(e),
    );
  }

  private async build(e: DataExport): Promise<{ status: string }> {
    const db = this.prisma.db;
    await db.dataExport.updateMany({
      where: { id: e.id, status: { in: [...OPEN] } },
      data: { status: 'RUNNING', progress: 1 },
    });
    let sheets: SheetSpec[];
    try {
      sheets = await this.sheets(e);
    } catch (err) {
      if (err instanceof AppError && err.getStatus() === 403) return this.fail(e.id, NOT_YOURS);
      throw err;
    }
    let last = 0;
    const { file, rows } = await buildWorkbook(sheets, async (done, total) => {
      const p = Math.min(95, Math.round((done / Math.max(total, 1)) * 95));
      if (p >= last + 5) {
        last = p;
        await db.dataExport.updateMany({
          where: { id: e.id, status: 'RUNNING' },
          data: { progress: p },
        });
      }
    });
    const key = `exports/${e.firmId}/${e.id}.xlsx`;
    await recordUpload(db, e.firmId, key, 'EXPORT');
    await this.storage.put(
      key,
      file,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    const now = new Date();
    const { count } = await db.dataExport.updateMany({
      where: { id: e.id, status: 'RUNNING' },
      data: {
        status: 'READY',
        progress: 100,
        rowCount: rows,
        fileKey: key,
        finishedAt: now,
        expiresAt: new Date(now.getTime() + EXPORT_KEEP_HOURS * HOUR_MS),
      },
    });
    await clearUpload(db, key);
    if (!count) {
      // Another run finished it first, or it was marked failed meanwhile. The key is the same
      // for every run of this export, so the file isn't deleted here (it may be the finished
      // one's): a file no row points at is deleted by the weekly storage check.
      return { status: 'not-open' };
    }
    if (e.kind !== 'EVERYTHING' && rows > EXPORT_NOTIFY_ROWS) await this.tellAdmins(e, rows);
    return { status: 'ready' };
  }

  /** The sheets, built from each list's own filter: the same rows the person sees there. */
  private async sheets(e: DataExport): Promise<SheetSpec[]> {
    const me = currentMember();
    const db = this.prisma.db;
    const f = (e.filters ?? {}) as Record<string, unknown>;
    const now = new Date();
    const can = await this.access();
    switch (e.kind) {
      case 'CLIENTS':
        if (!can.clients) throw new AppError('FORBIDDEN', 403, NOT_YOURS);
        return [clientsSheet(db, this.clients.listWhere(ClientsQuery.parse(f)), visibleCases(me))];
      case 'CASES':
        return [casesSheet(db, this.cases.listWhere(CasesQuery.parse(f)), now)];
      case 'HEARINGS': {
        const { where, orderBy } = this.hearings.listWhere(HearingsQuery.parse(f), now);
        return [hearingsSheet(db, where, orderBy, now)];
      }
      case 'INVOICES':
        return [invoicesSheet(db, await this.invoices.listWhere(InvoicesQuery.parse(f)))];
      case 'EVERYTHING':
        if (!me.isAdmin) throw new AppError('FORBIDDEN', 403, NOT_YOURS);
        return [
          clientsSheet(db, { deletedAt: null }, visibleCases(me)),
          casesSheet(db, visibleCases(me), now),
          partiesSheet(db),
          hearingsSheet(db, { case: visibleCases(me) }, [{ startsAt: 'desc' }, { id: 'asc' }], now),
          notesSheet(db),
          documentsSheet(db),
          invoicesSheet(db, await this.invoices.listWhere(InvoicesQuery.parse({}))),
          invoiceItemsSheet(db),
          paymentsSheet(db),
          membersSheet(db),
        ];
    }
  }

  /** A non-Admin's export of more than 50 rows: the firm's Admins are told, counts only. */
  private async tellAdmins(e: DataExport, rows: number) {
    const me = currentMember();
    if (me.isAdmin) return;
    const [one, many] = NOUN[e.kind as keyof typeof NOUN];
    const what = `${rows.toLocaleString('en-NG')} ${rows === 1 ? one : many}`;
    const [firm, admins] = await Promise.all([
      this.prisma.db.firm.findFirstOrThrow({ select: { name: true, slug: true } }),
      this.prisma.db.membership.findMany({
        where: { role: 'ADMIN', status: 'ACTIVE' },
        select: { user: { select: { id: true, email: true, fullName: true } } },
      }),
    ]);
    for (const a of admins) {
      // A closed account has no email left.
      if (!a.user.email) continue;
      await this.email
        .send({
          to: a.user.email,
          firmId: e.firmId,
          dedupeKey: `export-notice:${e.id}:${a.user.id}`,
          email: exportNoticeTemplate({
            name: a.user.fullName,
            firmName: firm.name,
            who: e.requestedByName,
            what,
            url: firmUrl(firm.slug, '/settings/audit'),
          }),
        })
        .catch((err: Error) => this.logger.error(`export notice failed: ${err.message}`));
    }
  }

  /** Marks an export failed with a message for the person, in their words. */
  async fail(id: string, error: string): Promise<{ status: string }> {
    await this.prisma.unscoped.dataExport.updateMany({
      where: { id, status: { in: [...OPEN] } },
      data: { status: 'FAILED', error, finishedAt: new Date() },
    });
    return { status: 'failed' };
  }

  // ───────────── Clean-up ─────────────

  /** Hourly, across firms: files past 24 hours are deleted; stuck exports are marked failed. */
  async sweep(now = new Date()): Promise<number> {
    // Unscoped on purpose: a system job across firms; each row names its firm.
    const due = await this.prisma.unscoped.dataExport.findMany({
      where: { status: 'READY', expiresAt: { lte: now } },
      select: { id: true, fileKey: true },
    });
    for (const d of due) {
      if (d.fileKey) await this.storage.delete(d.fileKey);
      await this.prisma.unscoped.dataExport.updateMany({
        where: { id: d.id, status: 'READY' },
        data: { status: 'EXPIRED', fileKey: null },
      });
    }
    await this.prisma.unscoped.dataExport.updateMany({
      where: {
        status: { in: [...OPEN] },
        createdAt: { lte: new Date(now.getTime() - 6 * HOUR_MS) },
      },
      data: {
        status: 'FAILED',
        error: 'This export took too long and was stopped. Try again.',
        finishedAt: now,
      },
    });
    if (due.length) this.logger.log(`exports expired: ${due.length}`);
    return due.length;
  }
}
