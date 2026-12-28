import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  formatAmount,
  formatDateKey,
  INVOICE_STATUS_LABEL,
  type InvoiceDetail,
  PAYMENT_METHOD_LABEL,
  VAT_LABEL,
} from '@gaskiya/shared';
import PDFDocument from 'pdfkit';

/** Inter (SIL Open Font License, assets/fonts): the built-in PDF fonts have no ₦ sign. */
function font(file: string): string {
  // src/invoices → ../../assets; dist/src/invoices → ../../../assets.
  for (const up of ['../../assets/fonts/', '../../../assets/fonts/']) {
    const path = fileURLToPath(new URL(`${up}${file}`, import.meta.url));
    if (existsSync(path)) return path;
  }
  throw new Error(`Font ${file} not found`);
}

const EVERGREEN = '#012821';
const INK = '#1a1f1d';
const MUTED = '#4b5550';
const LINE = '#e7e4da';

export interface PdfBrand {
  /** Logos are stored as PNG. Anything the PDF library can't draw falls back to the firm's name. */
  logo: { body: Buffer; mime: string } | null;
  /** "#0E9F6E"; falls back to Gaskiya evergreen. */
  colour: string | null;
}

/**
 * The invoice as a PDF (A4), made in the API with pdfkit (no headless browser). The firm's logo
 * and colour on top, the bank details to pay into, and the totals worked out by the API.
 */
export function renderInvoicePdf(inv: InvoiceDetail, brand: PdfBrand): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 48,
    info: {
      Title: inv.number ? `Invoice ${inv.number}` : 'Draft invoice',
      Author: inv.issuer.firmName,
      Creator: 'Gaskiya',
    },
  });
  doc.registerFont('regular', font('Inter-Regular.ttf'));
  doc.registerFont('bold', font('Inter-SemiBold.ttf'));
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const accent = /^#[0-9a-f]{6}$/i.test(brand.colour ?? '') ? brand.colour! : EVERGREEN;
  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const width = right - left;
  const { issuer, billTo } = inv;

  // ── Header: logo or name, and the invoice's number and status ──
  doc.rect(0, 0, doc.page.width, 6).fill(accent);
  let y = 48;
  let logoDrawn = false;
  if (brand.logo && /image\/(png|jpeg)/.test(brand.logo.mime)) {
    try {
      doc.image(brand.logo.body, left, y, { fit: [160, 56] });
      logoDrawn = true;
    } catch {
      logoDrawn = false;
    }
  }
  if (!logoDrawn)
    doc
      .font('bold')
      .fontSize(18)
      .fillColor(accent)
      .text(issuer.firmName, left, y + 8, { width: 280 });
  doc
    .font('bold')
    .fontSize(22)
    .fillColor(INK)
    .text(inv.number ? 'INVOICE' : 'DRAFT INVOICE', left, y, { width, align: 'right' });
  doc
    .font('regular')
    .fontSize(10)
    .fillColor(MUTED)
    .text(inv.number ?? 'Not sent yet: no number', left, y + 28, { width, align: 'right' })
    .text(`Status: ${INVOICE_STATUS_LABEL[inv.status]}`, { width, align: 'right' });

  // ── From and Bill to ──
  y = 128;
  const col = width / 2 - 8;
  const block = (title: string, lines: (string | null)[], x: number) => {
    doc
      .font('bold')
      .fontSize(9)
      .fillColor(MUTED)
      .text(title.toUpperCase(), x, y, { width: col, characterSpacing: 0.8 });
    doc.moveDown(0.3);
    lines
      .filter((l): l is string => !!l)
      .forEach((l, i) =>
        doc
          .font(i === 0 ? 'bold' : 'regular')
          .fontSize(i === 0 ? 11 : 10)
          .fillColor(INK)
          .text(l, x, undefined, { width: col }),
      );
    return doc.y;
  };
  const fromEnd = block(
    'From',
    [
      issuer.firmName,
      issuer.address,
      issuer.email,
      issuer.phone,
      issuer.taxId ? `TIN / VAT number: ${issuer.taxId}` : null,
    ],
    left,
  );
  const toEnd = block(
    'Bill to',
    [billTo.name, billTo.address, billTo.email, inv.caseTitle ? `Matter: ${inv.caseTitle}` : null],
    left + col + 16,
  );
  y = Math.max(fromEnd, toEnd) + 16;

  // ── Dates ──
  const facts: [string, string][] = [
    ['Issue date', formatDateKey(inv.issueDate)],
    ['Due date', formatDateKey(inv.dueDate)],
    ['Amount due', formatAmount(inv.balanceKobo)],
  ];
  doc.rect(left, y, width, 46).fill('#f7f5ee');
  facts.forEach(([k, v], i) => {
    const x = left + 14 + (i * (width - 28)) / 3;
    doc
      .font('regular')
      .fontSize(9)
      .fillColor(MUTED)
      .text(k, x, y + 9, { width: (width - 28) / 3 });
    doc
      .font('bold')
      .fontSize(11)
      .fillColor(INK)
      .text(v, x, y + 23, { width: (width - 28) / 3 });
  });
  y += 64;

  // ── Items ──
  const cols = {
    desc: left,
    qty: left + width * 0.55,
    unit: left + width * 0.67,
    amount: left + width * 0.83,
  };
  const colW = { desc: width * 0.53, qty: width * 0.1, unit: width * 0.15, amount: width * 0.17 };
  const header = () => {
    doc.font('bold').fontSize(9).fillColor(MUTED);
    doc.text('DESCRIPTION', cols.desc, y, { width: colW.desc });
    doc.text('QTY', cols.qty, y, { width: colW.qty, align: 'right' });
    doc.text('UNIT PRICE', cols.unit, y, { width: colW.unit, align: 'right' });
    doc.text('AMOUNT', cols.amount, y, { width: colW.amount, align: 'right' });
    y += 16;
    doc.moveTo(left, y).lineTo(right, y).lineWidth(1).strokeColor(accent).stroke();
    y += 8;
  };
  header();
  for (const item of inv.items) {
    doc.font('regular').fontSize(10);
    const h = Math.max(doc.heightOfString(item.description, { width: colW.desc }), 12);
    if (y + h > doc.page.height - 160) {
      doc.addPage();
      y = 48;
      header();
    }
    doc.fillColor(INK).text(item.description, cols.desc, y, { width: colW.desc });
    doc.text(qty(item.quantity), cols.qty, y, { width: colW.qty, align: 'right' });
    doc.text(formatAmount(item.unitPriceKobo), cols.unit, y, { width: colW.unit, align: 'right' });
    doc.text(formatAmount(item.amountKobo), cols.amount, y, { width: colW.amount, align: 'right' });
    y += h + 8;
    doc
      .moveTo(left, y - 4)
      .lineTo(right, y - 4)
      .lineWidth(0.5)
      .strokeColor(LINE)
      .stroke();
  }

  // ── Totals ──
  y += 6;
  const live = inv.payments.filter((p) => !p.reversed);
  const rows: [string, string, boolean][] = [
    ['Subtotal', formatAmount(inv.subtotalKobo), false],
    ...(inv.vatRateBp
      ? [[VAT_LABEL, formatAmount(inv.vatKobo), false] as [string, string, boolean]]
      : []),
    ['Total', formatAmount(inv.totalKobo), true],
    ...live.map(
      (p) =>
        [
          `${PAYMENT_METHOD_LABEL[p.method]}, ${formatDateKey(p.paidOn)}`,
          `-${formatAmount(p.amountKobo)}`,
          false,
        ] as [string, string, boolean],
    ),
    ...(live.length
      ? [['Balance due', formatAmount(inv.balanceKobo), true] as [string, string, boolean]]
      : []),
  ];
  if (y + rows.length * 18 > doc.page.height - 140) {
    doc.addPage();
    y = 48;
  }
  for (const [k, v, strong] of rows) {
    doc
      .font(strong ? 'bold' : 'regular')
      .fontSize(strong ? 11 : 10)
      .fillColor(INK);
    doc.text(k, left, y, { width: width * 0.78, align: 'right', lineBreak: false });
    doc.text(v, cols.amount - 20, y, { width: colW.amount + 20, align: 'right' });
    y += 18;
  }

  // ── How to pay, the note and the footer ──
  y += 14;
  const bank = [issuer.bankName, issuer.bankAccountName, issuer.bankAccountNumber];
  if (inv.status !== 'CANCELLED' && inv.status !== 'PAID' && bank.some(Boolean)) {
    if (y + 90 > doc.page.height - 60) {
      doc.addPage();
      y = 48;
    }
    doc
      .font('bold')
      .fontSize(9)
      .fillColor(MUTED)
      .text('HOW TO PAY', left, y, { characterSpacing: 0.8 });
    doc.moveDown(0.3);
    doc.font('regular').fontSize(10).fillColor(INK);
    if (issuer.bankName) doc.text(`Bank: ${issuer.bankName}`);
    if (issuer.bankAccountName) doc.text(`Account name: ${issuer.bankAccountName}`);
    if (issuer.bankAccountNumber)
      doc.font('bold').text(`Account number: ${issuer.bankAccountNumber}`);
    if (inv.number) doc.font('regular').text(`Please use ${inv.number} as the payment reference.`);
    y = doc.y + 14;
  }
  if (inv.cancelled) {
    doc
      .font('bold')
      .fontSize(11)
      .fillColor('#b42318')
      .text('This invoice was cancelled. Nothing is due.', left, y, { width });
    y = doc.y + 12;
  }
  if (inv.note) {
    doc.font('bold').fontSize(9).fillColor(MUTED).text('NOTE', left, y, { characterSpacing: 0.8 });
    doc.moveDown(0.3);
    doc.font('regular').fontSize(10).fillColor(INK).text(inv.note, { width });
    y = doc.y + 12;
  }
  if (issuer.footer)
    doc.font('regular').fontSize(9).fillColor(MUTED).text(issuer.footer, left, y, { width });

  doc.end();
  return done;
}

const qty = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(2));
