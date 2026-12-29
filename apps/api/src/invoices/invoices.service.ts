import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import {
  addDays,
  AGE_BUCKET_DAYS,
  type AgeBucket,
  cleanUp,
  type InvoiceAccess,
  InvoiceBody,
  type InvoiceDetail,
  InvoicesQuery,
  type InvoicesResponse,
  invoiceNumber,
  invoiceTotals,
  lagosDateKey,
  nairaToKobo,
  PAGE_SIZE,
  VAT_RATE_BP,
} from '@gaskiya/shared';
import type { Queue } from 'bullmq';
import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { auditFirm, changedFields } from '../audit/audit.js';
import { visibleCases } from '../cases/case-access.js';
import { authorLabels } from '../common/author-labels.js';
import { type CurrentMember, currentMember } from '../common/context/current-member.js';
import { Errors } from '../common/http/app-error.js';
import { dateKey, dateValue } from '../hearings/hearing-view.js';
import { QUEUES } from '../jobs/queues.js';
import { lockFirm, type ScopedTx } from '../prisma/prisma.factory.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { invoiceAccess, noInvoiceAccess, notAllowed, visibleInvoices } from './invoice-access.js';
import { INVOICE_EMAIL_JOB, type InvoiceEmailJob } from './invoice-mail.service.js';
import {
  billToOf,
  detailSelect,
  issuerOf,
  issuerSelect,
  OPEN_STATUSES,
  statusOf,
  summarySelect,
  toDetail,
  toSummary,
} from './invoice-view.js';

type Body = z.output<typeof InvoiceBody>;
type ListQuery = z.output<typeof InvoicesQuery>;

/** Who is asking and what they may do. Every invoice route starts here. */
/** Cash that came in: not reversed, and not withholding tax (which is deducted, not received). */
export const CASH_RECEIVED = {
  reversedAt: null,
  method: { not: 'WITHHOLDING_TAX' },
} satisfies Prisma.PaymentWhereInput;

/** Outstanding invoices in an ageing bucket: days past the due date, today in Lagos. */
export function ageWhere(bucket: AgeBucket, today: string): Prisma.InvoiceWhereInput {
  const { min, max } = AGE_BUCKET_DAYS[bucket];
  // overdue days = today − due, so due = today − days: a larger age is an earlier due date.
  return {
    status: { in: OPEN_STATUSES },
    dueDate: {
      ...(max !== null ? { gte: dateValue(addDays(today, -max)) } : {}),
      ...(min !== null ? { lte: dateValue(addDays(today, -min)) } : {}),
    },
  };
}

export interface InvoiceCtx {
  me: CurrentMember;
  access: InvoiceAccess;
  where: Prisma.InvoiceWhereInput;
}

/**
 * The firm's invoices to its clients (SPEC "Invoicing the firm's clients", 4a: manual payments).
 * Drafts can be edited; Send gives the number and locks the invoice. Totals are worked out here
 * from the items, never taken from the request.
 */
@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(QUEUES.invoices) private readonly queue: Queue,
  ) {}

  async ctx(): Promise<InvoiceCtx> {
    const me = currentMember();
    const [firm, member] = await Promise.all([
      this.prisma.db.firm.findFirstOrThrow({ select: { staffInvoices: true } }),
      this.prisma.db.membership.findFirstOrThrow({
        where: { id: me.membershipId },
        select: { billingAccess: true },
      }),
    ]);
    const access = invoiceAccess(me, firm, member);
    if (access === 'NONE') throw noInvoiceAccess();
    return { me, access, where: visibleInvoices(me, access) };
  }

  /** Admins and Lawyers write invoices; Staff never do. */
  async writer(): Promise<InvoiceCtx> {
    const c = await this.ctx();
    if (c.access !== 'FULL') throw notAllowed();
    return c;
  }

  /**
   * The invoices list's filter: billing access (throws without any), then the list's own filters.
   * Exports use the same one.
   */
  async listWhere(query: ListQuery): Promise<Prisma.InvoiceWhereInput> {
    const { where } = await this.ctx();
    return { AND: [where, this.filterWhere(query)] };
  }

  private filterWhere(query: ListQuery): Prisma.InvoiceWhereInput {
    const today = dateValue(lagosDateKey());
    const filter: Prisma.InvoiceWhereInput = (() => {
      switch (query.status) {
        case 'ISSUED':
          return { status: { notIn: ['DRAFT', 'CANCELLED'] } };
        case 'OUTSTANDING':
          return { status: { in: OPEN_STATUSES } };
        case 'OVERDUE':
          return { status: { in: OPEN_STATUSES }, dueDate: { lt: today } };
        case 'PART_PAID':
          return { status: { in: ['PART_PAID', 'OVERDUE'] }, amountPaidKobo: { gt: 0 } };
        case 'ALL':
          return {};
        default:
          return { status: query.status };
      }
    })();
    const q = query.q?.trim();
    const search: Prisma.InvoiceWhereInput = q
      ? {
          OR: [
            { number: { contains: q.toUpperCase() } },
            ...(cleanUp(q) ? [{ client: { nameNorm: { contains: cleanUp(q) } } }] : []),
          ],
        }
      : {};
    return {
      AND: [
        filter,
        search,
        query.clientId ? { clientId: query.clientId } : {},
        query.caseId ? { caseId: query.caseId } : {},
        // Analytics' click-throughs. Lagos calendar dates, both ends included.
        query.issuedFrom || query.issuedTo
          ? {
              issueDate: {
                ...(query.issuedFrom ? { gte: dateValue(query.issuedFrom) } : {}),
                ...(query.issuedTo ? { lte: dateValue(query.issuedTo) } : {}),
              },
            }
          : {},
        query.paidFrom || query.paidTo
          ? {
              payments: {
                some: {
                  ...CASH_RECEIVED,
                  paidOn: {
                    ...(query.paidFrom ? { gte: dateValue(query.paidFrom) } : {}),
                    ...(query.paidTo ? { lte: dateValue(query.paidTo) } : {}),
                  },
                },
              },
            }
          : {},
        query.age ? ageWhere(query.age, lagosDateKey()) : {},
      ],
    };
  }

  async list(query: ListQuery): Promise<InvoicesResponse> {
    const { where } = await this.ctx();
    const today = dateValue(lagosDateKey());
    const rows = await this.prisma.db.invoice.findMany({
      where: { AND: [where, this.filterWhere(query)] },
      orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      skip: (query.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE + 1,
      select: summarySelect,
    });
    const sum = async (extra: Prisma.InvoiceWhereInput) => {
      const a = await this.prisma.db.invoice.aggregate({
        where: { AND: [where, { status: { in: OPEN_STATUSES } }, extra] },
        _sum: { totalKobo: true, amountPaidKobo: true },
        _count: { _all: true },
      });
      return {
        kobo: Number(a._sum.totalKobo ?? 0) - Number(a._sum.amountPaidKobo ?? 0),
        count: a._count._all,
      };
    };
    const [outstanding, overdue] = await Promise.all([sum({}), sum({ dueDate: { lt: today } })]);
    const label = await authorLabels(
      this.prisma.db,
      rows.map((r) => r.createdById),
    );
    return {
      invoices: rows.slice(0, PAGE_SIZE).map((r) => toSummary(r, label)),
      page: query.page,
      hasMore: rows.length > PAGE_SIZE,
      totals: {
        outstandingKobo: outstanding.kobo,
        outstandingCount: outstanding.count,
        overdueKobo: overdue.kobo,
        overdueCount: overdue.count,
      },
    };
  }

  async get(id: string, given?: InvoiceCtx): Promise<InvoiceDetail> {
    const c = given ?? (await this.ctx());
    const [row, firm] = await Promise.all([
      this.prisma.db.invoice.findFirst({ where: { AND: [c.where, { id }] }, select: detailSelect }),
      this.prisma.db.firm.findFirstOrThrow({ select: issuerSelect }),
    ]);
    if (!row) throw Errors.notFound();
    const openCase =
      !!row.caseId &&
      (await this.prisma.db.case.count({
        where: { AND: [visibleCases(c.me), { id: row.caseId }] },
      })) > 0;
    const label = await authorLabels(this.prisma.db, [
      row.createdById,
      row.sentById,
      row.cancelledById,
      ...row.payments.flatMap((p) => [p.recordedById, p.reversedById]),
    ]);
    return toDetail(row, { ...c, firm, label, openCase });
  }

  async create(body: Body): Promise<InvoiceDetail> {
    const c = await this.writer();
    const id = await this.prisma.db.$transaction(async (tx) => {
      const caseTitle = await this.checkClientAndCase(tx, c.me, body.clientId, body.caseId);
      const totals = totalsOf(body);
      const row = await tx.invoice.create({
        data: {
          firmId: c.me.firmId,
          ...invoiceFields(body, totals),
          caseTitle,
          createdById: c.me.userId,
          createdByName: c.me.userName,
        },
        select: { id: true },
      });
      await writeItems(tx, c.me.firmId, row.id, body, totals.lines);
      await auditFirm(tx, {
        action: 'invoice.created',
        entity: 'invoice',
        entityId: row.id,
        changes: auditCase(body.caseId),
      });
      return row.id;
    });
    return this.get(id, c);
  }

  /** Drafts only: a sent invoice is locked (cancel it and duplicate it to change it). */
  async update(id: string, body: Body): Promise<InvoiceDetail> {
    const c = await this.writer();
    await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, c.me.firmId);
      const before = await tx.invoice.findFirst({
        where: { AND: [c.where, { id }] },
        include: { items: { orderBy: { position: 'asc' } } },
      });
      if (!before) throw Errors.notFound();
      if (before.status !== 'DRAFT')
        throw Errors.conflict(
          'A sent invoice can’t be changed. Cancel it and make a copy instead.',
        );
      const caseTitle = await this.checkClientAndCase(tx, c.me, body.clientId, body.caseId);
      const totals = totalsOf(body);
      const data = { ...invoiceFields(body, totals), caseTitle };
      await tx.invoice.update({ where: { id }, data });
      await tx.invoiceItem.deleteMany({ where: { invoiceId: id } });
      await writeItems(tx, c.me.firmId, id, body, totals.lines);
      const fields = changedFields(before, {
        clientId: data.clientId,
        caseId: data.caseId,
        issueDate: data.issueDate,
        dueDate: data.dueDate,
        vatRateBp: data.vatRateBp,
        note: data.note,
      });
      const itemsKey = (
        items: { description: string; quantity: unknown; unitPriceKobo: unknown }[],
      ) =>
        JSON.stringify(
          items.map((i) => [i.description, Number(i.quantity), Number(i.unitPriceKobo)]),
        );
      if (
        itemsKey(before.items) !==
        itemsKey(body.items.map((i) => ({ ...i, unitPriceKobo: nairaToKobo(i.unitPrice) })))
      )
        fields.push('items');
      if (fields.length)
        await auditFirm(tx, {
          action: 'invoice.updated',
          entity: 'invoice',
          entityId: id,
          changes: { fields: fields.map((f) => (f === 'vatRateBp' ? 'VAT' : f)) },
        });
    });
    return this.get(id, c);
  }

  /**
   * Send: gives the next number for the issue date's year (under the firm lock, so two sends
   * never get the same number), copies the firm's and client's details, and locks the invoice.
   * With `email`, the client gets it with the PDF (queued, with retries).
   */
  async send(id: string, email: boolean): Promise<InvoiceDetail> {
    const c = await this.writer();
    const sentAt = new Date();
    await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, c.me.firmId);
      const inv = await tx.invoice.findFirst({
        where: { AND: [c.where, { id }] },
        select: {
          id: true,
          status: true,
          issueDate: true,
          dueDate: true,
          totalKobo: true,
          caseTitle: true,
          case: { select: { title: true } },
          client: { select: { name: true, address: true, email: true, deletedAt: true } },
          _count: { select: { items: true } },
        },
      });
      if (!inv) throw Errors.notFound();
      if (inv.status !== 'DRAFT') throw Errors.conflict('This invoice has already been sent.');
      if (inv.client.deletedAt)
        throw Errors.conflict('Its client is in trash. Restore the client first.');
      if (!inv._count.items) throw Errors.conflict('Add at least one item first.');
      if (email && !inv.client.email)
        throw Errors.conflict('Add the client’s email address first, or mark the invoice as sent.');
      const firm = await tx.firm.findFirstOrThrow({
        select: { ...issuerSelect, invoicePrefix: true },
      });
      const year = Number(dateKey(inv.issueDate).slice(0, 4));
      const last = await tx.invoice.aggregate({ where: { year }, _max: { seq: true } });
      const seq = (last._max.seq ?? 0) + 1;
      const number = invoiceNumber(firm.invoicePrefix, year, seq);
      const status = statusOf({ ...inv, sentAt, cancelledAt: null, amountPaidKobo: 0 });
      await tx.invoice.update({
        where: { id },
        data: {
          number,
          year,
          seq,
          status,
          caseTitle: inv.case?.title ?? inv.caseTitle,
          issuer: issuerOf(firm),
          billTo: billToOf(inv.client),
          sentAt,
          sentById: c.me.userId,
          sentByName: c.me.userName,
        },
      });
      await auditFirm(tx, {
        action: 'invoice.sent',
        entity: 'invoice',
        entityId: id,
        changes: { number, emailed: email },
      });
    });
    if (email) await this.queueEmail(c.me.firmId, id, `invoice-email:${id}:${sentAt.getTime()}`);
    return this.get(id, c);
  }

  /** "Email again": the client gets the invoice (and its PDF) once more. */
  async emailAgain(id: string): Promise<InvoiceDetail> {
    const c = await this.writer();
    const inv = await this.prisma.db.invoice.findFirst({
      where: { AND: [c.where, { id }] },
      select: { sentAt: true, cancelledAt: true, client: { select: { email: true } } },
    });
    if (!inv) throw Errors.notFound();
    if (!inv.sentAt || inv.cancelledAt)
      throw Errors.conflict('Only a sent invoice can be emailed.');
    if (!inv.client.email) throw Errors.conflict('Add the client’s email address first.');
    const at = Date.now();
    await this.prisma.db.$transaction((tx) =>
      auditFirm(tx, { action: 'invoice.emailed', entity: 'invoice', entityId: id }),
    );
    await this.queueEmail(c.me.firmId, id, `invoice-email:${id}:${at}`);
    return this.get(id, c);
  }

  /** Keeps the invoice and its number. Refused while payments stand: reverse them first. */
  async cancel(id: string, reason: string | null): Promise<InvoiceDetail> {
    const c = await this.writer();
    await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, c.me.firmId);
      const inv = await tx.invoice.findFirst({
        where: { AND: [c.where, { id }] },
        select: { status: true, amountPaidKobo: true },
      });
      if (!inv) throw Errors.notFound();
      if (inv.status === 'DRAFT')
        throw Errors.conflict('A draft isn’t sent yet. Delete it instead.');
      if (inv.status === 'CANCELLED') throw Errors.conflict('This invoice is already cancelled.');
      if (Number(inv.amountPaidKobo) > 0)
        throw Errors.conflict('This invoice has payments. Reverse them first.');
      await tx.invoice.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancelledById: c.me.userId,
          cancelledByName: c.me.userName,
          cancelReason: reason,
        },
      });
      await auditFirm(tx, {
        action: 'invoice.cancelled',
        entity: 'invoice',
        entityId: id,
        changes: { status: { from: inv.status, to: 'CANCELLED' } },
      });
    });
    return this.get(id, c);
  }

  /** A new draft with the same client, case, items, VAT and note; dated today. */
  async duplicate(id: string): Promise<InvoiceDetail> {
    const c = await this.writer();
    const newId = await this.prisma.db.$transaction(async (tx) => {
      const src = await tx.invoice.findFirst({
        where: { AND: [c.where, { id }] },
        include: {
          items: { orderBy: { position: 'asc' } },
          client: { select: { deletedAt: true } },
        },
      });
      if (!src) throw Errors.notFound();
      if (src.client.deletedAt)
        throw Errors.conflict('Its client is in trash. Restore the client first.');
      const firm = await tx.firm.findFirstOrThrow({ select: { invoiceDueDays: true } });
      // Keep the case only while this person can still see it.
      const kase = src.caseId
        ? await tx.case.findFirst({
            where: { id: src.caseId, ...visibleCases(c.me) },
            select: { id: true, title: true },
          })
        : null;
      const today = lagosDateKey();
      const row = await tx.invoice.create({
        data: {
          firmId: c.me.firmId,
          clientId: src.clientId,
          caseId: kase?.id ?? null,
          caseTitle: kase?.title ?? null,
          issueDate: dateValue(today),
          dueDate: dateValue(addDays(today, firm.invoiceDueDays)),
          vatRateBp: src.vatRateBp,
          subtotalKobo: src.subtotalKobo,
          vatKobo: src.vatKobo,
          totalKobo: src.totalKobo,
          note: src.note,
          duplicatedFromId: src.id,
          createdById: c.me.userId,
          createdByName: c.me.userName,
        },
        select: { id: true },
      });
      await tx.invoiceItem.createMany({
        data: src.items.map((i, position) => ({
          firmId: c.me.firmId,
          invoiceId: row.id,
          description: i.description,
          quantity: i.quantity,
          unitPriceKobo: i.unitPriceKobo,
          amountKobo: i.amountKobo,
          position,
        })),
      });
      await auditFirm(tx, {
        action: 'invoice.created',
        entity: 'invoice',
        entityId: row.id,
        changes: { copiedFrom: src.number ?? 'a draft', ...auditCase(kase?.id ?? null) },
      });
      return row.id;
    });
    return this.get(newId, c);
  }

  /** Admins; drafts only, to trash (restorable for 30 days). Sent invoices are cancelled instead. */
  async trash(id: string): Promise<void> {
    const c = await this.ctx();
    await this.prisma.db.$transaction(async (tx) => {
      const inv = await tx.invoice.findFirst({
        where: { AND: [c.where, { id }] },
        select: { status: true },
      });
      if (!inv) throw Errors.notFound();
      if (inv.status !== 'DRAFT')
        throw Errors.conflict('Only a draft can be deleted. Cancel a sent invoice instead.');
      await tx.invoice.update({
        where: { id },
        data: { deletedAt: new Date(), deletedById: c.me.userId },
      });
      await auditFirm(tx, { action: 'invoice.trashed', entity: 'invoice', entityId: id });
    });
  }

  /** "Stop reminders" (or start them again) for one invoice. */
  async setReminders(id: string, off: boolean): Promise<InvoiceDetail> {
    const c = await this.writer();
    await this.prisma.db.$transaction(async (tx) => {
      const { count } = await tx.invoice.updateMany({
        where: { AND: [c.where, { id, remindersOff: !off }] },
        data: { remindersOff: off },
      });
      if (count)
        await auditFirm(tx, {
          action: off ? 'invoice.reminders_stopped' : 'invoice.reminders_restarted',
          entity: 'invoice',
          entityId: id,
        });
    });
    return this.get(id, c);
  }

  private async queueEmail(firmId: string, invoiceId: string, key: string) {
    const data: InvoiceEmailJob = { firmId, invoiceId, kind: 'invoice', key };
    await this.queue.add(INVOICE_EMAIL_JOB, data, { jobId: key.replaceAll(':', '-') });
  }

  /** The client must be live; the case (optional) must be one of theirs that this person can see. */
  private async checkClientAndCase(
    tx: ScopedTx,
    me: CurrentMember,
    clientId: string,
    caseId: string | null,
  ): Promise<string | null> {
    const client = await tx.client.findFirst({
      where: { id: clientId, deletedAt: null },
      select: { id: true },
    });
    if (!client) throw Errors.validation({ clientId: ['Pick a client from the list'] });
    if (!caseId) return null;
    const kase = await tx.case.findFirst({
      where: { id: caseId, clientId, ...visibleCases(me) },
      select: { title: true },
    });
    if (!kase) throw Errors.validation({ caseId: ['Pick one of this client’s cases'] });
    return kase.title;
  }
}

function totalsOf(body: Body) {
  return invoiceTotals(
    body.items.map((i) => ({ quantity: i.quantity, unitPriceKobo: nairaToKobo(i.unitPrice) })),
    body.vat,
  );
}

function invoiceFields(body: Body, totals: ReturnType<typeof totalsOf>) {
  return {
    clientId: body.clientId,
    caseId: body.caseId,
    issueDate: dateValue(body.issueDate),
    dueDate: dateValue(body.dueDate),
    vatRateBp: body.vat ? VAT_RATE_BP : 0,
    subtotalKobo: totals.subtotalKobo,
    vatKobo: totals.vatKobo,
    totalKobo: totals.totalKobo,
    note: body.note,
  };
}

async function writeItems(
  tx: ScopedTx,
  firmId: string,
  invoiceId: string,
  body: Body,
  lines: number[],
) {
  await tx.invoiceItem.createMany({
    data: body.items.map((i, position) => ({
      firmId,
      invoiceId,
      description: i.description,
      quantity: i.quantity,
      unitPriceKobo: nairaToKobo(i.unitPrice),
      amountKobo: lines[position]!,
      position,
    })),
  });
}

/** Lets a case's History include its invoices (the audit screen matches `caseId`). */
const auditCase = (caseId: string | null) => (caseId ? { caseId } : {});
