import { PassThrough } from 'node:stream';
import {
  CASE_STATUS_LABEL,
  CASE_TYPE_LABEL,
  CLIENT_TYPE_LABEL,
  DOCUMENT_TYPE_LABEL,
  HEARING_PURPOSE_LABEL,
  INVOICE_STATUS_LABEL,
  lagosDateKey,
  PARTY_ROLE_LABEL,
  PAYMENT_METHOD_LABEL,
  ROLE_LABEL,
} from '@gaskiya/shared';
import ExcelJS from 'exceljs';
import type { Prisma } from '../../generated/prisma/client.js';
import { startOfLagosToday } from '../cases/case-access.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/** Rows read per query: keeps memory flat for a firm with tens of thousands of rows. */
const BATCH = 1000;
/** Excel's limit for one cell. */
const MAX_CELL = 32_000;

type Cell = string | number | Date | null;

interface Column {
  header: string;
  width: number;
  /** date: a Lagos calendar date; money: naira from kobo. */
  type?: 'date' | 'money' | 'number';
}

/** A sheet: its columns, how many rows it will have, and the rows in batches. */
export interface SheetSpec {
  name: string;
  columns: Column[];
  count: () => Promise<number>;
  /** Rows from `skip`, at most `take`. */
  rows: (skip: number, take: number) => Promise<Cell[][]>;
}

const DAY = (d: Date | string) =>
  new Date(`${typeof d === 'string' ? d : lagosDateKey(d)}T00:00:00Z`);
/** A date-only column (stored at UTC midnight) as an Excel date. */
const dateOnly = (d: Date | null) =>
  d ? new Date(d.toISOString().slice(0, 10) + 'T00:00:00Z') : null;
const naira = (kobo: bigint | number | null) => (kobo === null ? null : Number(kobo) / 100);
const yesNo = (v: boolean) => (v ? 'Yes' : 'No');
const text = (v: string | null | undefined) =>
  v ? (v.length > MAX_CELL ? `${v.slice(0, MAX_CELL)}…` : v) : null;

/**
 * Writes the sheets into one .xlsx, streaming, and returns the file. `onRows` reports progress.
 * Text is written as text, never as a formula, so a cell starting with "=" stays harmless.
 */
export async function buildWorkbook(
  sheets: SheetSpec[],
  onRows: (done: number, total: number) => Promise<void>,
): Promise<{ file: Buffer; rows: number }> {
  const counts = await Promise.all(sheets.map((s) => s.count()));
  const total = counts.reduce((a, b) => a + b, 0);
  const out = new PassThrough();
  const chunks: Buffer[] = [];
  out.on('data', (c: Buffer) => chunks.push(c));
  const finished = new Promise<void>((resolve, reject) => {
    out.on('end', resolve);
    out.on('error', reject);
  });
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useStyles: true });
  wb.creator = 'Gaskiya';

  let done = 0;
  for (const [i, sheet] of sheets.entries()) {
    const ws = wb.addWorksheet(sheet.name, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = sheet.columns.map((c, k) => ({
      header: c.header,
      key: `c${k}`,
      width: c.width,
      style:
        c.type === 'date'
          ? { numFmt: 'dd/mm/yyyy' }
          : c.type === 'money'
            ? { numFmt: '#,##0.00' }
            : {},
    }));
    ws.getRow(1).font = { bold: true };
    ws.getRow(1).commit();
    for (let skip = 0; skip < counts[i]!; skip += BATCH) {
      const rows = await sheet.rows(skip, BATCH);
      for (const r of rows) ws.addRow(r).commit();
      done += rows.length;
      await onRows(done, total);
      if (rows.length < BATCH) break;
    }
    ws.commit();
  }
  await wb.commit();
  await finished;
  return { file: Buffer.concat(chunks), rows: done };
}

// ───────────── The sheets ─────────────

type Db = PrismaService['db'];

export function clientsSheet(
  db: Db,
  where: Prisma.ClientWhereInput,
  caseWhere: Prisma.CaseWhereInput,
): SheetSpec {
  return {
    name: 'Clients',
    columns: [
      { header: 'Client name', width: 32 },
      { header: 'Type', width: 22 },
      { header: 'Phone', width: 18 },
      { header: 'Email', width: 28 },
      { header: 'Address', width: 36 },
      { header: 'Notes', width: 36 },
      { header: 'Agreed to receive updates', width: 14 },
      { header: 'Cases', width: 8, type: 'number' },
      { header: 'Added on', width: 13, type: 'date' },
    ],
    count: () => db.client.count({ where }),
    rows: async (skip, take) =>
      (
        await db.client.findMany({
          where,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          skip,
          take,
          select: {
            name: true,
            type: true,
            phone: true,
            email: true,
            address: true,
            notes: true,
            updatesAgreed: true,
            createdAt: true,
            _count: { select: { cases: { where: caseWhere } } },
          },
        })
      ).map((c) => [
        c.name,
        CLIENT_TYPE_LABEL[c.type],
        c.phone,
        c.email,
        text(c.address),
        text(c.notes),
        yesNo(c.updatesAgreed),
        c._count.cases,
        DAY(c.createdAt),
      ]),
  };
}

export function casesSheet(db: Db, where: Prisma.CaseWhereInput, now = new Date()): SheetSpec {
  return {
    name: 'Cases',
    columns: [
      { header: 'Case title', width: 40 },
      { header: 'Suit number', width: 20 },
      { header: 'Client', width: 28 },
      { header: 'Case type', width: 20 },
      { header: 'Status', width: 12 },
      { header: 'Court', width: 40 },
      { header: 'Judge', width: 28 },
      { header: 'Assigned to', width: 30 },
      { header: 'Next hearing date', width: 14, type: 'date' },
      { header: 'Next hearing time', width: 10 },
      { header: 'Next hearing purpose', width: 20 },
      { header: 'Opened on', width: 13, type: 'date' },
    ],
    count: () => db.case.count({ where }),
    rows: async (skip, take) =>
      (
        await db.case.findMany({
          where,
          orderBy: [{ title: 'asc' }, { id: 'asc' }],
          skip,
          take,
          select: {
            title: true,
            suitNumber: true,
            caseType: true,
            caseTypeDetail: true,
            status: true,
            createdAt: true,
            client: { select: { name: true } },
            court: { select: { name: true } },
            judge: { select: { name: true } },
            assignments: {
              orderBy: { createdAt: 'asc' },
              select: { membership: { select: { user: { select: { fullName: true } } } } },
            },
            hearings: {
              where: {
                startsAt: { gte: startOfLagosToday(now) },
                outcomeRecordedAt: null,
                cancelledAt: null,
              },
              orderBy: { startsAt: 'asc' },
              take: 1,
              select: { date: true, time: true, purpose: true, purposeDetail: true },
            },
          },
        })
      ).map((c) => {
        const h = c.hearings[0];
        return [
          c.title,
          c.suitNumber,
          c.client.name,
          c.caseType === 'OTHER' && c.caseTypeDetail
            ? c.caseTypeDetail
            : CASE_TYPE_LABEL[c.caseType],
          CASE_STATUS_LABEL[c.status],
          c.court?.name ?? null,
          c.judge?.name ?? null,
          c.assignments.map((a) => a.membership.user.fullName).join(', ') || null,
          h ? dateOnly(h.date) : null,
          h?.time ?? null,
          h
            ? h.purpose === 'OTHER' && h.purposeDetail
              ? h.purposeDetail
              : HEARING_PURPOSE_LABEL[h.purpose]
            : null,
          DAY(c.createdAt),
        ];
      }),
  };
}

const hearingState = (
  h: {
    cancelledAt: Date | null;
    outcomeRecordedAt: Date | null;
    startsAt: Date;
  },
  now: Date,
) =>
  h.cancelledAt
    ? 'Cancelled'
    : h.outcomeRecordedAt
      ? 'Outcome recorded'
      : h.startsAt >= startOfLagosToday(now)
        ? 'Upcoming'
        : 'Needs an outcome';

export function hearingsSheet(
  db: Db,
  where: Prisma.HearingWhereInput,
  orderBy: Prisma.HearingOrderByWithRelationInput[],
  now = new Date(),
): SheetSpec {
  return {
    name: 'Hearings',
    columns: [
      { header: 'Date', width: 13, type: 'date' },
      { header: 'Time', width: 8 },
      { header: 'Case title', width: 40 },
      { header: 'Suit number', width: 20 },
      { header: 'Client', width: 28 },
      { header: 'Court', width: 40 },
      { header: 'Purpose', width: 20 },
      { header: 'Status', width: 18 },
      { header: 'Outcome', width: 40 },
      { header: 'Adjournment reason', width: 28 },
      { header: 'Added by', width: 22 },
    ],
    count: () => db.hearing.count({ where }),
    rows: async (skip, take) =>
      (
        await db.hearing.findMany({
          where,
          orderBy,
          skip,
          take,
          select: {
            date: true,
            time: true,
            startsAt: true,
            purpose: true,
            purposeDetail: true,
            outcome: true,
            adjournmentReason: true,
            outcomeRecordedAt: true,
            cancelledAt: true,
            createdByName: true,
            case: {
              select: {
                title: true,
                suitNumber: true,
                client: { select: { name: true } },
                court: { select: { name: true } },
              },
            },
          },
        })
      ).map((h) => [
        dateOnly(h.date),
        h.time,
        h.case.title,
        h.case.suitNumber,
        h.case.client.name,
        h.case.court?.name ?? null,
        h.purpose === 'OTHER' && h.purposeDetail
          ? h.purposeDetail
          : HEARING_PURPOSE_LABEL[h.purpose],
        hearingState(h, now),
        text(h.outcome),
        text(h.adjournmentReason),
        h.createdByName,
      ]),
  };
}

export function invoicesSheet(db: Db, where: Prisma.InvoiceWhereInput): SheetSpec {
  return {
    name: 'Invoices',
    columns: [
      { header: 'Invoice number', width: 16 },
      { header: 'Status', width: 14 },
      { header: 'Client', width: 28 },
      { header: 'Case', width: 36 },
      { header: 'Issue date', width: 13, type: 'date' },
      { header: 'Due date', width: 13, type: 'date' },
      { header: 'Subtotal (₦)', width: 15, type: 'money' },
      { header: 'VAT (₦)', width: 13, type: 'money' },
      { header: 'Total (₦)', width: 15, type: 'money' },
      { header: 'Paid (₦)', width: 15, type: 'money' },
      { header: 'Balance (₦)', width: 15, type: 'money' },
      { header: 'Created by', width: 22 },
    ],
    count: () => db.invoice.count({ where }),
    rows: async (skip, take) =>
      (
        await db.invoice.findMany({
          where,
          orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
          skip,
          take,
          select: {
            number: true,
            status: true,
            issueDate: true,
            dueDate: true,
            subtotalKobo: true,
            vatKobo: true,
            totalKobo: true,
            amountPaidKobo: true,
            caseTitle: true,
            createdByName: true,
            client: { select: { name: true } },
            case: { select: { title: true } },
          },
        })
      ).map((i) => [
        i.number ?? 'Draft',
        INVOICE_STATUS_LABEL[i.status],
        i.client.name,
        i.case?.title ?? i.caseTitle,
        dateOnly(i.issueDate),
        dateOnly(i.dueDate),
        naira(i.subtotalKobo),
        naira(i.vatKobo),
        naira(i.totalKobo),
        naira(i.amountPaidKobo),
        i.status === 'CANCELLED' || i.status === 'DRAFT'
          ? 0
          : naira(i.totalKobo - i.amountPaidKobo),
        i.createdByName,
      ]),
  };
}

// "Export everything" only (Admins).

export function partiesSheet(db: Db): SheetSpec {
  const where: Prisma.CasePartyWhereInput = { case: { deletedAt: null } };
  return {
    name: 'Parties',
    columns: [
      { header: 'Case title', width: 40 },
      { header: 'Suit number', width: 20 },
      { header: 'Party name', width: 32 },
      { header: 'Role', width: 16 },
    ],
    count: () => db.caseParty.count({ where }),
    rows: async (skip, take) =>
      (
        await db.caseParty.findMany({
          where,
          orderBy: [{ case: { title: 'asc' } }, { createdAt: 'asc' }, { id: 'asc' }],
          skip,
          take,
          select: { name: true, role: true, case: { select: { title: true, suitNumber: true } } },
        })
      ).map((p) => [p.case.title, p.case.suitNumber, p.name, PARTY_ROLE_LABEL[p.role]]),
  };
}

export function notesSheet(db: Db): SheetSpec {
  const where: Prisma.CaseNoteWhereInput = { case: { deletedAt: null } };
  return {
    name: 'Notes',
    columns: [
      { header: 'Case title', width: 40 },
      { header: 'Suit number', width: 20 },
      { header: 'Date', width: 13, type: 'date' },
      { header: 'By', width: 22 },
      { header: 'Note', width: 80 },
    ],
    count: () => db.caseNote.count({ where }),
    rows: async (skip, take) =>
      (
        await db.caseNote.findMany({
          where,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          skip,
          take,
          select: {
            body: true,
            authorName: true,
            isSystem: true,
            createdAt: true,
            case: { select: { title: true, suitNumber: true } },
          },
        })
      ).map((n) => [
        n.case.title,
        n.case.suitNumber,
        DAY(n.createdAt),
        n.isSystem ? 'Gaskiya' : n.authorName,
        text(n.body),
      ]),
  };
}

export function documentsSheet(db: Db): SheetSpec {
  const where: Prisma.DocumentWhereInput = { deletedAt: null, case: { deletedAt: null } };
  return {
    name: 'Documents list',
    columns: [
      { header: 'Case title', width: 40 },
      { header: 'Suit number', width: 20 },
      { header: 'File name', width: 40 },
      { header: 'Type', width: 18 },
      { header: 'Size (KB)', width: 10, type: 'number' },
      { header: 'Uploaded by', width: 22 },
      { header: 'Uploaded on', width: 13, type: 'date' },
    ],
    count: () => db.document.count({ where }),
    rows: async (skip, take) =>
      (
        await db.document.findMany({
          where,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          skip,
          take,
          select: {
            fileName: true,
            docType: true,
            sizeBytes: true,
            uploadedByName: true,
            createdAt: true,
            case: { select: { title: true, suitNumber: true } },
          },
        })
      ).map((d) => [
        d.case.title,
        d.case.suitNumber,
        d.fileName,
        DOCUMENT_TYPE_LABEL[d.docType],
        Math.max(1, Math.round(Number(d.sizeBytes) / 1024)),
        d.uploadedByName,
        DAY(d.createdAt),
      ]),
  };
}

export function invoiceItemsSheet(db: Db): SheetSpec {
  const where: Prisma.InvoiceItemWhereInput = { invoice: { deletedAt: null } };
  return {
    name: 'Invoice items',
    columns: [
      { header: 'Invoice number', width: 16 },
      { header: 'Client', width: 28 },
      { header: 'Description', width: 50 },
      { header: 'Quantity', width: 10, type: 'number' },
      { header: 'Unit price (₦)', width: 15, type: 'money' },
      { header: 'Amount (₦)', width: 15, type: 'money' },
    ],
    count: () => db.invoiceItem.count({ where }),
    rows: async (skip, take) =>
      (
        await db.invoiceItem.findMany({
          where,
          orderBy: [{ invoice: { issueDate: 'desc' } }, { invoiceId: 'asc' }, { position: 'asc' }],
          skip,
          take,
          select: {
            description: true,
            quantity: true,
            unitPriceKobo: true,
            amountKobo: true,
            invoice: { select: { number: true, client: { select: { name: true } } } },
          },
        })
      ).map((i) => [
        i.invoice.number ?? 'Draft',
        i.invoice.client.name,
        text(i.description),
        Number(i.quantity),
        naira(i.unitPriceKobo),
        naira(i.amountKobo),
      ]),
  };
}

export function paymentsSheet(db: Db): SheetSpec {
  const where: Prisma.PaymentWhereInput = { invoice: { deletedAt: null } };
  return {
    name: 'Payments',
    columns: [
      { header: 'Invoice number', width: 16 },
      { header: 'Client', width: 28 },
      { header: 'Paid on', width: 13, type: 'date' },
      { header: 'Amount (₦)', width: 15, type: 'money' },
      { header: 'Method', width: 16 },
      { header: 'Reference', width: 22 },
      { header: 'Recorded by', width: 22 },
      { header: 'Reversed', width: 10 },
    ],
    count: () => db.payment.count({ where }),
    rows: async (skip, take) =>
      (
        await db.payment.findMany({
          where,
          orderBy: [{ paidOn: 'desc' }, { id: 'asc' }],
          skip,
          take,
          select: {
            paidOn: true,
            amountKobo: true,
            method: true,
            reference: true,
            paystackReference: true,
            recordedByName: true,
            reversedAt: true,
            invoice: { select: { number: true, client: { select: { name: true } } } },
          },
        })
      ).map((p) => [
        p.invoice.number ?? 'Draft',
        p.invoice.client.name,
        dateOnly(p.paidOn),
        naira(p.amountKobo),
        PAYMENT_METHOD_LABEL[p.method],
        p.reference ?? p.paystackReference,
        p.recordedByName,
        yesNo(!!p.reversedAt),
      ]),
  };
}

export function membersSheet(db: Db): SheetSpec {
  return {
    name: 'Members',
    columns: [
      { header: 'Name', width: 26 },
      { header: 'Email', width: 30 },
      { header: 'Role', width: 10 },
      { header: 'Status', width: 12 },
      { header: 'Joined', width: 13, type: 'date' },
    ],
    count: () => db.membership.count(),
    rows: async (skip, take) =>
      (
        await db.membership.findMany({
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          skip,
          take,
          select: {
            role: true,
            status: true,
            createdAt: true,
            user: { select: { fullName: true, email: true } },
          },
        })
      ).map((m) => [
        m.user.fullName,
        m.user.email,
        ROLE_LABEL[m.role],
        m.status === 'ACTIVE' ? 'Active' : 'Removed',
        DAY(m.createdAt),
      ]),
  };
}
