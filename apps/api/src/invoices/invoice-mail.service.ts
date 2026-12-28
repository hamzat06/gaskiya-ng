import { Injectable, Logger } from '@nestjs/common';
import { formatAmount, formatDateKey, type InvoiceDetail } from '@gaskiya/shared';
import { asStored } from '../common/author-labels.js';
import type { CurrentMember } from '../common/context/current-member.js';
import { runAsFirm } from '../common/context/request-context.js';
import { LOGO_PATH, logoKey } from '../firms/firm-settings.service.js';
import { EmailService } from '../notifications/email.service.js';
import { invoiceReminderTemplate, invoiceTemplate } from '../notifications/email.templates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { type PdfBrand, renderInvoicePdf } from './invoice-pdf.js';
import { detailSelect, issuerSelect, toDetail } from './invoice-view.js';

export const INVOICE_EMAIL_JOB = 'invoice-email';

export interface InvoiceEmailJob {
  firmId: string;
  invoiceId: string;
  kind: 'invoice' | 'reminder';
  /** The send's dedupe key: retries of one job send once. */
  key: string;
}

/** Jobs read invoices as the firm (no member): every invoice, nothing allowed. */
const SYSTEM_READER = {
  isAdmin: true,
  canWrite: false,
  role: 'ADMIN',
} as unknown as CurrentMember;

/**
 * Emails an invoice to its client with the PDF attached (Send, Email again, overdue reminders).
 * The PDF is made here, in the job, so no file goes through Redis. Idempotent per dedupe key.
 */
@Injectable()
export class InvoiceMailService {
  private readonly logger = new Logger(InvoiceMailService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly storage: StorageService,
  ) {}

  /** The invoice and the firm's logo and colour, as the firm's own job (no person). */
  async load(
    invoiceId: string,
  ): Promise<{ inv: InvoiceDetail; brand: PdfBrand; to: string | null; firmEmail: string } | null> {
    const [row, firm] = await Promise.all([
      this.prisma.db.invoice.findFirst({
        where: { id: invoiceId, deletedAt: null },
        select: detailSelect,
      }),
      this.prisma.db.firm.findFirstOrThrow({
        select: { ...issuerSelect, logoUrl: true, brandColour: true },
      }),
    ]);
    if (!row) return null;
    const inv = toDetail(row, {
      me: SYSTEM_READER,
      access: 'FULL',
      firm,
      label: asStored,
      openCase: false,
    });
    return {
      inv,
      brand: { logo: await this.logo(firm.logoUrl), colour: firm.brandColour },
      to: row.client.deletedAt ? null : row.client.email,
      firmEmail: firm.email,
    };
  }

  /** The firm's logo and colour for its PDFs. */
  async brand(): Promise<PdfBrand> {
    const firm = await this.prisma.db.firm.findFirstOrThrow({
      select: { logoUrl: true, brandColour: true },
    });
    return { logo: await this.logo(firm.logoUrl), colour: firm.brandColour };
  }

  async deliver(job: InvoiceEmailJob): Promise<boolean> {
    return runAsFirm({ id: job.firmId }, async () => {
      const loaded = await this.load(job.invoiceId);
      const inv = loaded?.inv;
      const due = inv && inv.number && inv.status !== 'CANCELLED' && inv.status !== 'DRAFT';
      const stillOverdue = job.kind === 'invoice' || inv?.status === 'OVERDUE';
      if (!loaded || !inv || !due || !stillOverdue || !loaded.to) {
        this.logger.log(`invoice email ${job.invoiceId}: no longer due, skipped`);
        return false;
      }
      const facts = {
        firmName: inv.issuer.firmName,
        firmEmail: loaded.firmEmail,
        clientName: inv.billTo.name,
        number: inv.number!,
        total: formatAmount(inv.totalKobo),
        balance: formatAmount(inv.balanceKobo),
        dueDate: formatDateKey(inv.dueDate),
        bank: {
          name: inv.issuer.bankName,
          accountName: inv.issuer.bankAccountName,
          accountNumber: inv.issuer.bankAccountNumber,
        },
      };
      const pdf = await renderInvoicePdf(inv, loaded.brand);
      const sent = await this.email.send({
        to: loaded.to,
        firmId: job.firmId,
        dedupeKey: job.key,
        email: job.kind === 'invoice' ? invoiceTemplate(facts) : invoiceReminderTemplate(facts),
        attachments: [{ filename: `${inv.number}.pdf`, content: pdf }],
      });
      if (sent)
        await this.prisma.db.invoice.updateMany({
          where: { id: job.invoiceId },
          data: { emailedAt: new Date() },
        });
      return sent;
    });
  }

  private async logo(url: string | null): Promise<PdfBrand['logo']> {
    const m = url ? LOGO_PATH.exec(url) : null;
    if (!m) return null;
    try {
      const body = await this.storage.get(logoKey(m[1]!, `${m[2]}.${m[3]}`));
      return { body, mime: m[3] === 'jpg' ? 'image/jpeg' : `image/${m[3]}` };
    } catch {
      return null;
    }
  }
}
