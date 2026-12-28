import {
  type InvoiceAccess,
  type InvoiceBillTo,
  type InvoiceDetail,
  type InvoiceIssuer,
  type InvoiceStatus,
  type InvoiceSummary,
  lagosDateKey,
} from '@gaskiya/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AuthorLabel } from '../common/author-labels.js';
import type { CurrentMember } from '../common/context/current-member.js';
import { dateKey } from '../hearings/hearing-view.js';

/**
 * The status rule, in one place. Overdue = sent (or part-paid) and past the due date, Lagos
 * time; an invoice due today is not overdue yet. The daily job stores OVERDUE; screens work it
 * out live too, so they're right before the job has run.
 */
export function statusOf(
  i: {
    sentAt: Date | null;
    cancelledAt: Date | null;
    totalKobo: number | bigint;
    amountPaidKobo: number | bigint;
    dueDate: Date;
  },
  today = lagosDateKey(),
): InvoiceStatus {
  if (i.cancelledAt) return 'CANCELLED';
  if (!i.sentAt) return 'DRAFT';
  const paid = Number(i.amountPaidKobo);
  if (paid >= Number(i.totalKobo)) return 'PAID';
  if (dateKey(i.dueDate) < today) return 'OVERDUE';
  return paid > 0 ? 'PART_PAID' : 'SENT';
}

/** Statuses an invoice can still take payments in. */
export const OPEN_STATUSES: InvoiceStatus[] = ['SENT', 'PART_PAID', 'OVERDUE'];

export const summarySelect = {
  id: true,
  number: true,
  status: true,
  caseTitle: true,
  issueDate: true,
  dueDate: true,
  totalKobo: true,
  amountPaidKobo: true,
  sentAt: true,
  cancelledAt: true,
  createdById: true,
  createdByName: true,
  client: { select: { id: true, name: true } },
  case: { select: { id: true, title: true, deletedAt: true } },
} satisfies Prisma.InvoiceSelect;

export const detailSelect = {
  ...summarySelect,
  clientId: true,
  caseId: true,
  vatRateBp: true,
  subtotalKobo: true,
  vatKobo: true,
  note: true,
  issuer: true,
  billTo: true,
  sentById: true,
  sentByName: true,
  emailedAt: true,
  cancelledById: true,
  cancelledByName: true,
  cancelReason: true,
  remindersOff: true,
  remindersSent: true,
  client: {
    select: { id: true, name: true, email: true, address: true, deletedAt: true },
  },
  items: {
    orderBy: { position: 'asc' },
    select: { id: true, description: true, quantity: true, unitPriceKobo: true, amountKobo: true },
  },
  payments: {
    orderBy: [{ paidOn: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      amountKobo: true,
      method: true,
      paidOn: true,
      reference: true,
      note: true,
      recordedById: true,
      recordedByName: true,
      createdAt: true,
      reversedAt: true,
      reversedById: true,
      reversedByName: true,
      reversalNote: true,
    },
  },
} satisfies Prisma.InvoiceSelect;

export type SummaryRow = Prisma.InvoiceGetPayload<{ select: typeof summarySelect }>;
export type DetailRow = Prisma.InvoiceGetPayload<{ select: typeof detailSelect }>;

export function toSummary(
  r: SummaryRow,
  label: AuthorLabel,
  today = lagosDateKey(),
): InvoiceSummary {
  const total = Number(r.totalKobo);
  const paid = Number(r.amountPaidKobo);
  const status = statusOf(r, today);
  return {
    id: r.id,
    number: r.number,
    status,
    client: { id: r.client.id, name: r.client.name },
    case: r.case ? { id: r.case.id, title: r.case.title, trashed: !!r.case.deletedAt } : null,
    caseTitle: r.case?.title ?? r.caseTitle,
    issueDate: dateKey(r.issueDate),
    dueDate: dateKey(r.dueDate),
    totalKobo: total,
    paidKobo: paid,
    balanceKobo: status === 'CANCELLED' ? 0 : total - paid,
    createdByName: label(r.createdById, r.createdByName),
  };
}

/** The firm details for a draft: today's settings. A sent invoice uses its stored copy. */
export const issuerSelect = {
  name: true,
  address: true,
  city: true,
  state: true,
  email: true,
  phone: true,
  bankName: true,
  bankAccountName: true,
  bankAccountNumber: true,
  taxId: true,
  invoiceFooter: true,
  invoiceReminders: true,
} satisfies Prisma.FirmSelect;
export type IssuerFirm = Prisma.FirmGetPayload<{ select: typeof issuerSelect }>;

export function issuerOf(f: IssuerFirm): InvoiceIssuer {
  const address = [f.address, f.city, f.state].filter(Boolean).join(', ') || null;
  return {
    firmName: f.name,
    address,
    email: f.email,
    phone: f.phone,
    bankName: f.bankName,
    bankAccountName: f.bankAccountName,
    bankAccountNumber: f.bankAccountNumber,
    taxId: f.taxId,
    footer: f.invoiceFooter,
  };
}

export function billToOf(c: {
  name: string;
  address: string | null;
  email: string | null;
}): InvoiceBillTo {
  return { name: c.name, address: c.address, email: c.email };
}

export function toDetail(
  r: DetailRow,
  ctx: {
    me: CurrentMember;
    access: InvoiceAccess;
    firm: IssuerFirm;
    label: AuthorLabel;
    /** The invoice's case is one this person can open. */
    openCase: boolean;
  },
): InvoiceDetail {
  const { me, access, firm, label } = ctx;
  const summary = toSummary(r, label);
  const status = summary.status;
  const sent = !!r.sentAt;
  const live = !r.cancelledAt;
  const full = access === 'FULL' && me.canWrite;
  const takesPayments = access !== 'NONE' && me.canWrite;
  return {
    ...summary,
    items: r.items.map((i) => ({
      id: i.id,
      description: i.description,
      quantity: Number(i.quantity),
      unitPriceKobo: Number(i.unitPriceKobo),
      amountKobo: Number(i.amountKobo),
    })),
    subtotalKobo: Number(r.subtotalKobo),
    vatKobo: Number(r.vatKobo),
    vatRateBp: r.vatRateBp,
    note: r.note,
    issuer: sent && r.issuer ? (r.issuer as InvoiceIssuer) : issuerOf(firm),
    billTo: sent && r.billTo ? (r.billTo as InvoiceBillTo) : billToOf(r.client),
    sent: r.sentAt
      ? { at: r.sentAt.toISOString(), byName: label(r.sentById, r.sentByName ?? '') }
      : null,
    emailedAt: r.emailedAt?.toISOString() ?? null,
    cancelled: r.cancelledAt
      ? {
          at: r.cancelledAt.toISOString(),
          byName: label(r.cancelledById, r.cancelledByName ?? ''),
          reason: r.cancelReason,
        }
      : null,
    remindersOff: r.remindersOff,
    remindersSent: r.remindersSent,
    firmReminders: firm.invoiceReminders,
    payments: r.payments.map((p) => ({
      id: p.id,
      amountKobo: Number(p.amountKobo),
      method: p.method,
      paidOn: dateKey(p.paidOn),
      reference: p.reference,
      note: p.note,
      recordedByName: label(p.recordedById, p.recordedByName),
      recordedAt: p.createdAt.toISOString(),
      reversed: p.reversedAt
        ? {
            at: p.reversedAt.toISOString(),
            byName: label(p.reversedById, p.reversedByName ?? ''),
            note: p.reversalNote ?? '',
          }
        : null,
    })),
    can: {
      edit: full && status === 'DRAFT',
      send: full && status === 'DRAFT' && !r.client.deletedAt,
      email:
        full && sent && live && !!(r.client.email ?? (r.billTo as InvoiceBillTo | null)?.email),
      recordPayment: takesPayments && sent && live && summary.balanceKobo > 0,
      reversePayment: takesPayments && live,
      cancel: full && sent && live && Number(r.amountPaidKobo) === 0,
      duplicate: full,
      delete: me.isAdmin && me.canWrite && status === 'DRAFT',
      stopReminders: full && sent && live && status !== 'PAID',
      openCase: ctx.openCase,
    },
  };
}
