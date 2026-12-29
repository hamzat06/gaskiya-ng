import { z } from 'zod';
import { AgeBucket } from './analytics.js';
import { optionalText } from './cases.js';
import { DateKey } from './dates.js';

/**
 * Invoicing the firm's clients (SPEC "Invoicing the firm's clients", 4a). Money is kept in kobo
 * (whole numbers) everywhere; the totals rules below are the only place they are worked out, so
 * the form, the API and the PDF always agree.
 */

// ───────────── Statuses and methods ─────────────

export const InvoiceStatus = z.enum(['DRAFT', 'SENT', 'PART_PAID', 'PAID', 'OVERDUE', 'CANCELLED']);
export type InvoiceStatus = z.infer<typeof InvoiceStatus>;

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  DRAFT: 'Draft',
  SENT: 'Sent',
  PART_PAID: 'Part-paid',
  PAID: 'Paid',
  OVERDUE: 'Overdue',
  CANCELLED: 'Cancelled',
};

export const PaymentMethod = z.enum([
  'CASH',
  'BANK_TRANSFER',
  'USSD',
  'WITHHOLDING_TAX',
  'PAYSTACK',
]);
export type PaymentMethod = z.infer<typeof PaymentMethod>;

/** Payments a person records by hand. PAYSTACK comes with online payments (4b). */
export const ManualPaymentMethod = z.enum(['BANK_TRANSFER', 'CASH', 'USSD', 'WITHHOLDING_TAX'], {
  error: 'Pick how it was paid',
});
export type ManualPaymentMethod = z.infer<typeof ManualPaymentMethod>;

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  BANK_TRANSFER: 'Bank transfer',
  CASH: 'Cash',
  USSD: 'USSD',
  WITHHOLDING_TAX: 'Withholding tax deducted',
  PAYSTACK: 'Paid online (Paystack)',
};

/**
 * Who may do what with invoices, for the app (the API enforces the same rules).
 * FULL: Admins and Lawyers. BILLING: Staff with Billing access (every sent invoice in the firm,
 * record payments). PAYMENTS: other Staff when the firm allows it (sent invoices on their cases,
 * record payments). NONE: other Staff.
 */
export const InvoiceAccess = z.enum(['FULL', 'BILLING', 'PAYMENTS', 'NONE']);
export type InvoiceAccess = z.infer<typeof InvoiceAccess>;

// ───────────── Money ─────────────

/** VAT in Nigeria: 7.5%, in basis points. Defined here only. */
export const VAT_RATE_BP = 750;
export const VAT_LABEL = 'VAT (7.5%)';

/** The largest amount on one line or one payment: ₦10 billion. */
const MAX_KOBO = 1_000_000_000_000;

/** ₦ amounts as typed ("250,000", "1,500.5") → a clean string "250000.50". Idempotent. */
export const NairaAmount = z
  .union([z.string(), z.number()], { error: 'Enter an amount' })
  .transform((v, ctx) => {
    const raw = String(v).replace(/[₦,\s]/g, '');
    if (!raw) {
      ctx.addIssue({ code: 'custom', message: 'Enter an amount' });
      return z.NEVER;
    }
    if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Enter an amount in naira, like 250,000 or 1,500.50',
      });
      return z.NEVER;
    }
    const [whole, frac = ''] = raw.split('.');
    const out = `${BigInt(whole!).toString()}.${frac.padEnd(2, '0')}`;
    if (nairaToKobo(out) > MAX_KOBO) {
      ctx.addIssue({ code: 'custom', message: 'That amount is too large' });
      return z.NEVER;
    }
    return out;
  });

/** "250000.50" → 25000050. Only for strings NairaAmount has already cleaned. */
export function nairaToKobo(naira: string): number {
  const [whole, frac = '0'] = naira.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0').slice(0, 2));
}

/** 25000050 → "250000.50", for filling in a form. */
export function koboToNaira(kobo: number): string {
  return `${Math.floor(kobo / 100)}.${String(kobo % 100).padStart(2, '0')}`;
}

/** Invoice amounts, always with kobo: 25000050 → "₦250,000.50". */
export function formatAmount(kobo: number): string {
  const sign = kobo < 0 ? '-' : '';
  const abs = Math.abs(kobo);
  const whole = Math.floor(abs / 100).toLocaleString('en-NG');
  return `${sign}₦${whole}.${String(abs % 100).padStart(2, '0')}`;
}

/** Quantities: up to two decimal places ("1.5" hours). */
export const Quantity = z.coerce
  .number({ error: 'Enter a quantity' })
  .positive('Enter a quantity above 0')
  .max(100_000, 'Keep the quantity under 100,000')
  .refine((q) => Math.abs(q * 100 - Math.round(q * 100)) < 1e-6, 'Use at most two decimal places');

/** One line: quantity × unit price, rounded to the kobo (half up). */
export function lineAmountKobo(quantity: number, unitPriceKobo: number): number {
  const hundredths = Math.round(quantity * 100);
  return Math.floor((hundredths * unitPriceKobo + 50) / 100);
}

/** VAT on a subtotal, rounded to the kobo (half up). */
export function vatKobo(subtotalKobo: number, rateBp = VAT_RATE_BP): number {
  return Math.floor((subtotalKobo * rateBp + 5_000) / 10_000);
}

export interface InvoiceTotals {
  lines: number[];
  subtotalKobo: number;
  vatKobo: number;
  totalKobo: number;
}

/** The invoice's totals. VAT is worked out on the subtotal once, not line by line. */
export function invoiceTotals(
  items: { quantity: number; unitPriceKobo: number }[],
  vat: boolean,
): InvoiceTotals {
  const lines = items.map((i) => lineAmountKobo(i.quantity, i.unitPriceKobo));
  const subtotal = lines.reduce((a, b) => a + b, 0);
  const v = vat ? vatKobo(subtotal) : 0;
  return { lines, subtotalKobo: subtotal, vatKobo: v, totalKobo: subtotal + v };
}

/** "OKF-2027-0001". */
export function invoiceNumber(prefix: string, year: number, seq: number): string {
  return `${prefix}-${year}-${String(seq).padStart(4, '0')}`;
}

/** Overdue reminders: the day after the due date, then 7 and 14 days after that. */
export const REMINDER_DAYS_OVERDUE = [1, 8, 15] as const;

// ───────────── Writing an invoice ─────────────

export const MAX_INVOICE_ITEMS = 50;

export const InvoiceItemBody = z.object({
  description: z
    .string()
    .trim()
    .min(1, 'Describe the work or cost')
    .max(500, 'Keep this under 500 characters'),
  quantity: Quantity,
  unitPrice: NairaAmount,
});
export type InvoiceItemBody = z.input<typeof InvoiceItemBody>;

export const InvoiceBody = z
  .object({
    clientId: z.uuid('Pick a client'),
    caseId: z
      .union([z.uuid('Pick a case'), z.literal('')])
      .nullish()
      .transform((v) => v || null),
    issueDate: DateKey,
    dueDate: DateKey,
    vat: z.boolean(),
    note: optionalText(1000),
    items: z
      .array(InvoiceItemBody)
      .min(1, 'Add at least one item')
      .max(MAX_INVOICE_ITEMS, `An invoice can have up to ${MAX_INVOICE_ITEMS} items`),
  })
  .refine((b) => b.dueDate >= b.issueDate, {
    message: 'The due date can’t be before the issue date',
    path: ['dueDate'],
  });
export type InvoiceBody = z.input<typeof InvoiceBody>;

/** Send: with `email`, the client gets it with the PDF; without, it is only numbered and locked. */
export const SendInvoiceBody = z.object({ email: z.boolean() });
export type SendInvoiceBody = z.input<typeof SendInvoiceBody>;

export const CancelInvoiceBody = z.object({ reason: optionalText(500) });
export type CancelInvoiceBody = z.input<typeof CancelInvoiceBody>;

export const InvoiceRemindersBody = z.object({ off: z.boolean() });
export type InvoiceRemindersBody = z.input<typeof InvoiceRemindersBody>;

export const RecordPaymentBody = z
  .object({
    method: ManualPaymentMethod,
    amount: NairaAmount,
    paidOn: DateKey,
    /** Bank or USSD reference; the receipt number for withholding tax. */
    reference: optionalText(100),
    note: optionalText(500),
  })
  .refine((b) => b.method !== 'WITHHOLDING_TAX' || !!b.reference, {
    message: 'Enter the withholding tax receipt number',
    path: ['reference'],
  })
  .refine((b) => nairaToKobo(b.amount) > 0, {
    message: 'Enter an amount above 0',
    path: ['amount'],
  });
export type RecordPaymentBody = z.input<typeof RecordPaymentBody>;

export const ReversePaymentBody = z.object({
  note: z
    .string()
    .trim()
    .min(3, 'Say why this payment is being reversed')
    .max(500, 'Keep this under 500 characters'),
});
export type ReversePaymentBody = z.input<typeof ReversePaymentBody>;

// ───────────── Lists ─────────────

/** "Outstanding" = sent, part-paid or overdue. */
export const InvoiceFilter = z.enum([
  'ALL',
  'ISSUED',
  'OUTSTANDING',
  'OVERDUE',
  'DRAFT',
  'PART_PAID',
  'PAID',
  'CANCELLED',
]);
export type InvoiceFilter = z.infer<typeof InvoiceFilter>;

export const INVOICE_FILTER_LABEL: Record<InvoiceFilter, string> = {
  ALL: 'All',
  ISSUED: 'Sent (not cancelled)',
  OUTSTANDING: 'Outstanding',
  OVERDUE: 'Overdue',
  DRAFT: 'Drafts',
  PART_PAID: 'Part-paid',
  PAID: 'Paid',
  CANCELLED: 'Cancelled',
};

export const InvoicesQuery = z.object({
  status: InvoiceFilter.default('ALL'),
  clientId: z.uuid().optional(),
  caseId: z.uuid().optional(),
  /** Invoice number, or part of it ("0012"). */
  q: z.string().trim().max(40).optional(),
  /** Issued between these Lagos dates. */
  issuedFrom: DateKey.optional(),
  issuedTo: DateKey.optional(),
  /** With cash received between these Lagos dates (not reversed; withholding tax left out). */
  paidFrom: DateKey.optional(),
  paidTo: DateKey.optional(),
  /** Outstanding, by days past the due date today. */
  age: AgeBucket.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export type InvoicesQuery = z.input<typeof InvoicesQuery>;

export const InvoiceSummary = z.object({
  id: z.string(),
  number: z.string().nullable(),
  status: InvoiceStatus,
  client: z.object({ id: z.string(), name: z.string() }),
  /** Null when the invoice has no case, or its case was deleted for good (see caseTitle). */
  case: z.object({ id: z.string(), title: z.string(), trashed: z.boolean() }).nullable(),
  caseTitle: z.string().nullable(),
  issueDate: z.string(),
  dueDate: z.string(),
  totalKobo: z.number().int(),
  paidKobo: z.number().int(),
  balanceKobo: z.number().int(),
  createdByName: z.string(),
});
export type InvoiceSummary = z.infer<typeof InvoiceSummary>;

export const InvoicesResponse = z.object({
  invoices: z.array(InvoiceSummary),
  page: z.number().int(),
  hasMore: z.boolean(),
  /** Across every invoice this person can see, whatever the filter. */
  totals: z.object({
    outstandingKobo: z.number().int(),
    outstandingCount: z.number().int(),
    overdueKobo: z.number().int(),
    overdueCount: z.number().int(),
  }),
});
export type InvoicesResponse = z.infer<typeof InvoicesResponse>;

// ───────────── One invoice ─────────────

/** The firm's details printed on the invoice. Copied at Send; drafts show today's settings. */
export const InvoiceIssuer = z.object({
  firmName: z.string(),
  address: z.string().nullable(),
  email: z.string(),
  phone: z.string().nullable(),
  bankName: z.string().nullable(),
  bankAccountName: z.string().nullable(),
  bankAccountNumber: z.string().nullable(),
  taxId: z.string().nullable(),
  footer: z.string().nullable(),
});
export type InvoiceIssuer = z.infer<typeof InvoiceIssuer>;

export const InvoiceBillTo = z.object({
  name: z.string(),
  address: z.string().nullable(),
  email: z.string().nullable(),
});
export type InvoiceBillTo = z.infer<typeof InvoiceBillTo>;

export const InvoicePayment = z.object({
  id: z.string(),
  amountKobo: z.number().int(),
  method: PaymentMethod,
  paidOn: z.string(),
  reference: z.string().nullable(),
  note: z.string().nullable(),
  recordedByName: z.string(),
  recordedAt: z.iso.datetime(),
  reversed: z.object({ at: z.iso.datetime(), byName: z.string(), note: z.string() }).nullable(),
});
export type InvoicePayment = z.infer<typeof InvoicePayment>;

export const InvoiceDetail = InvoiceSummary.extend({
  items: z.array(
    z.object({
      id: z.string(),
      description: z.string(),
      quantity: z.number(),
      unitPriceKobo: z.number().int(),
      amountKobo: z.number().int(),
    }),
  ),
  subtotalKobo: z.number().int(),
  vatKobo: z.number().int(),
  vatRateBp: z.number().int(),
  note: z.string().nullable(),
  issuer: InvoiceIssuer,
  billTo: InvoiceBillTo,
  sent: z.object({ at: z.iso.datetime(), byName: z.string() }).nullable(),
  emailedAt: z.iso.datetime().nullable(),
  cancelled: z
    .object({ at: z.iso.datetime(), byName: z.string(), reason: z.string().nullable() })
    .nullable(),
  remindersOff: z.boolean(),
  remindersSent: z.number().int(),
  /** The firm has overdue reminders switched on. */
  firmReminders: z.boolean(),
  payments: z.array(InvoicePayment),
  /** What this person may do now (the API enforces the same). */
  can: z.object({
    edit: z.boolean(),
    send: z.boolean(),
    email: z.boolean(),
    recordPayment: z.boolean(),
    reversePayment: z.boolean(),
    cancel: z.boolean(),
    duplicate: z.boolean(),
    delete: z.boolean(),
    stopReminders: z.boolean(),
    /** The case link works for this person (Billing access doesn't open cases). */
    openCase: z.boolean(),
  }),
});
export type InvoiceDetail = z.infer<typeof InvoiceDetail>;

// ───────────── Settings → Invoices ─────────────

export const InvoicePrefix = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{2,6}$/, 'Use 2 to 6 letters or digits, like INV or OKF');

export const InvoiceSettingsBody = z.object({
  prefix: InvoicePrefix,
  bankName: optionalText(100),
  bankAccountName: optionalText(150),
  bankAccountNumber: z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v ? v.replace(/\s/g, '') : null))
    .refine((v) => v === null || /^\d{10}$/.test(v), 'Enter the 10-digit account number'),
  taxId: optionalText(40),
  dueDays: z.coerce
    .number({ error: 'Enter a number of days' })
    .int('Enter whole days')
    .min(0, 'Enter 0 or more days')
    .max(365, 'Keep it to a year or less'),
  vatDefault: z.boolean(),
  footer: optionalText(500),
  reminders: z.boolean(),
  staffInvoices: z.boolean(),
});
export type InvoiceSettingsBody = z.input<typeof InvoiceSettingsBody>;

export const InvoiceSettings = z.object({
  prefix: z.string(),
  bankName: z.string().nullable(),
  bankAccountName: z.string().nullable(),
  bankAccountNumber: z.string().nullable(),
  taxId: z.string().nullable(),
  dueDays: z.number().int(),
  vatDefault: z.boolean(),
  footer: z.string().nullable(),
  reminders: z.boolean(),
  staffInvoices: z.boolean(),
  /** The number the next sent invoice will get this year, e.g. "OKF-2027-0004". */
  nextNumber: z.string(),
});
export type InvoiceSettings = z.infer<typeof InvoiceSettings>;
