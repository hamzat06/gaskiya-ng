import { Injectable } from '@nestjs/common';
import {
  formatAmount,
  type InvoiceDetail,
  lagosDateKey,
  nairaToKobo,
  RecordPaymentBody,
} from '@gaskiya/shared';
import type { z } from 'zod';
import { auditFirm } from '../audit/audit.js';
import { Errors } from '../common/http/app-error.js';
import { dateValue } from '../hearings/hearing-view.js';
import { lockFirm } from '../prisma/prisma.factory.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { statusOf } from './invoice-view.js';
import { InvoicesService } from './invoices.service.js';

/**
 * Payments recorded by hand (cash, bank transfer, USSD, withholding tax deducted). Admins,
 * Lawyers, and Staff when the Admin allows it. A payment is never deleted: a wrong one is
 * reversed with a note, and the balance and status follow. All under the firm lock, so two
 * payments recorded at once can't take the invoice past its total.
 */
@Injectable()
export class InvoicePaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: InvoicesService,
  ) {}

  async record(id: string, body: z.output<typeof RecordPaymentBody>): Promise<InvoiceDetail> {
    const c = await this.invoices.ctx();
    if (body.paidOn > lagosDateKey())
      throw Errors.validation({ paidOn: ['The payment date can’t be in the future'] });
    const amount = nairaToKobo(body.amount);
    await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, c.me.firmId);
      const inv = await tx.invoice.findFirst({
        where: { AND: [c.where, { id }] },
        select: {
          status: true,
          sentAt: true,
          cancelledAt: true,
          dueDate: true,
          totalKobo: true,
          amountPaidKobo: true,
        },
      });
      if (!inv) throw Errors.notFound();
      if (!inv.sentAt) throw Errors.conflict('Send the invoice before recording payments.');
      if (inv.cancelledAt) throw Errors.conflict('This invoice is cancelled.');
      const balance = Number(inv.totalKobo) - Number(inv.amountPaidKobo);
      if (balance <= 0) throw Errors.conflict('This invoice is already paid in full.');
      if (amount > balance)
        throw Errors.validation({
          amount: [`That’s more than the balance of ${formatAmount(balance)}`],
        });
      await tx.payment.create({
        data: {
          firmId: c.me.firmId,
          invoiceId: id,
          amountKobo: amount,
          method: body.method,
          paidOn: dateValue(body.paidOn),
          reference: body.reference,
          note: body.note,
          recordedById: c.me.userId,
          recordedByName: c.me.userName,
        },
      });
      const paid = Number(inv.amountPaidKobo) + amount;
      const status = statusOf({ ...inv, amountPaidKobo: paid });
      await tx.invoice.update({ where: { id }, data: { amountPaidKobo: paid, status } });
      // Amount and method only: references and notes stay off the log.
      await auditFirm(tx, {
        action: 'invoice.payment_recorded',
        entity: 'invoice',
        entityId: id,
        changes: { amountKobo: amount, method: body.method, ...statusChange(inv.status, status) },
      });
    });
    return this.invoices.get(id, c);
  }

  async reverse(id: string, paymentId: string, note: string): Promise<InvoiceDetail> {
    const c = await this.invoices.ctx();
    await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, c.me.firmId);
      const inv = await tx.invoice.findFirst({
        where: { AND: [c.where, { id }] },
        select: {
          status: true,
          sentAt: true,
          cancelledAt: true,
          dueDate: true,
          totalKobo: true,
          amountPaidKobo: true,
        },
      });
      if (!inv) throw Errors.notFound();
      const p = await tx.payment.findFirst({
        where: { id: paymentId, invoiceId: id },
        select: { amountKobo: true, method: true, reversedAt: true },
      });
      if (!p) throw Errors.notFound();
      if (p.reversedAt) throw Errors.conflict('This payment has already been reversed.');
      const { count } = await tx.payment.updateMany({
        where: { id: paymentId, reversedAt: null },
        data: {
          reversedAt: new Date(),
          reversedById: c.me.userId,
          reversedByName: c.me.userName,
          reversalNote: note,
        },
      });
      if (!count) throw Errors.conflict('This payment has already been reversed.');
      const paid = Number(inv.amountPaidKobo) - Number(p.amountKobo);
      const status = statusOf({ ...inv, amountPaidKobo: paid });
      await tx.invoice.update({ where: { id }, data: { amountPaidKobo: paid, status } });
      await auditFirm(tx, {
        action: 'invoice.payment_reversed',
        entity: 'invoice',
        entityId: id,
        changes: {
          amountKobo: Number(p.amountKobo),
          method: p.method,
          ...statusChange(inv.status, status),
        },
      });
    });
    return this.invoices.get(id, c);
  }
}

const statusChange = (from: string, to: string) => (from !== to ? { status: { from, to } } : {});
