import { Injectable } from '@nestjs/common';
import {
  type InvoiceSettings,
  InvoiceSettingsBody,
  invoiceNumber,
  lagosDateKey,
} from '@gaskiya/shared';
import type { z } from 'zod';
import { auditFirm, changedFields } from '../audit/audit.js';
import { currentMember } from '../common/context/current-member.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { InvoicesService } from './invoices.service.js';

const settingsSelect = {
  invoicePrefix: true,
  bankName: true,
  bankAccountName: true,
  bankAccountNumber: true,
  taxId: true,
  invoiceDueDays: true,
  invoiceVatDefault: true,
  invoiceFooter: true,
  invoiceReminders: true,
  staffInvoices: true,
} as const;

/**
 * Settings → Invoices. Admins change them; anyone who writes invoices reads them (the New invoice
 * form uses the due days and VAT default). The two switches are audited on their own.
 */
@Injectable()
export class InvoiceSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: InvoicesService,
  ) {}

  async get(): Promise<InvoiceSettings> {
    await this.invoices.ctx();
    return this.read();
  }

  async save(body: z.output<typeof InvoiceSettingsBody>): Promise<InvoiceSettings> {
    const me = currentMember();
    const data = {
      invoicePrefix: body.prefix,
      bankName: body.bankName,
      bankAccountName: body.bankAccountName,
      bankAccountNumber: body.bankAccountNumber,
      taxId: body.taxId,
      invoiceDueDays: body.dueDays,
      invoiceVatDefault: body.vatDefault,
      invoiceFooter: body.footer,
      invoiceReminders: body.reminders,
      staffInvoices: body.staffInvoices,
    };
    await this.prisma.db.$transaction(async (tx) => {
      const before = await tx.firm.findFirstOrThrow({ select: settingsSelect });
      await tx.firm.update({ where: { id: me.firmId }, data });
      const { invoiceReminders, staffInvoices, ...rest } = data;
      const fields = changedFields(before, rest);
      if (fields.length)
        await auditFirm(tx, {
          action: 'firm.invoice_settings_updated',
          entity: 'firm',
          entityId: me.firmId,
          changes: { fields },
        });
      if (invoiceReminders !== before.invoiceReminders)
        await auditFirm(tx, {
          action: invoiceReminders ? 'firm.invoice_reminders_on' : 'firm.invoice_reminders_off',
          entity: 'firm',
          entityId: me.firmId,
        });
      if (staffInvoices !== before.staffInvoices)
        await auditFirm(tx, {
          action: staffInvoices ? 'firm.staff_invoices_on' : 'firm.staff_invoices_off',
          entity: 'firm',
          entityId: me.firmId,
        });
    });
    return this.read();
  }

  private async read(): Promise<InvoiceSettings> {
    const f = await this.prisma.db.firm.findFirstOrThrow({ select: settingsSelect });
    const year = Number(lagosDateKey().slice(0, 4));
    const last = await this.prisma.db.invoice.aggregate({ where: { year }, _max: { seq: true } });
    return {
      prefix: f.invoicePrefix,
      bankName: f.bankName,
      bankAccountName: f.bankAccountName,
      bankAccountNumber: f.bankAccountNumber,
      taxId: f.taxId,
      dueDays: f.invoiceDueDays,
      vatDefault: f.invoiceVatDefault,
      footer: f.invoiceFooter,
      reminders: f.invoiceReminders,
      staffInvoices: f.staffInvoices,
      nextNumber: invoiceNumber(f.invoicePrefix, year, (last._max.seq ?? 0) + 1),
    };
  }
}
