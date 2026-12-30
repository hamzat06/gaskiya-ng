import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { addDays, invoiceTotals, lagosDateKey, lineAmountKobo, vatKobo } from '@gaskiya/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { OverdueService } from '../../src/invoices/overdue.service.js';
import { EmailService } from '../../src/notifications/email.service.js';
import type { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, uniq } from '../helpers/firms.js';
import { expectRepliesToFirm } from '../helpers/mail.js';

/** Invoicing, 4a (manual payments): totals, numbering, locks, statuses, the daily job, access. */
let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let email: EmailService;
const today = lagosDateKey();
const year = Number(today.slice(0, 4));

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  email = app.get(EmailService);
  await resetDatabase();
});
afterAll(async () => {
  await app?.close();
});

/** A firm with a Lawyer and Staff on one case, an unassigned Lawyer, and a client with email. */
async function setUp() {
  const f = await h.newFirm();
  const lawyer = await h.join(f.admin, f.slug, 'LAWYER', 'Bola Lawyer');
  const staff = await h.join(f.admin, f.slug, 'STAFF', 'Sade Staff');
  const outsider = await h.join(f.admin, f.slug, 'LAWYER', 'Uche Other');
  const clientEmail = `${uniq('client')}@example.ng`;
  const client = await f.admin.post('/clients', {
    type: 'CORPORATE',
    name: 'Okoro Holdings',
    email: clientEmail,
  });
  expect(client.status).toBe(201);
  const kase = await f.admin.post('/cases', {
    title: `Okoro ${uniq('v')} Bank`,
    caseType: 'CIVIL',
    clientId: client.body.id,
    assigneeIds: [lawyer.membershipId, staff.membershipId],
  });
  expect(kase.status).toBe(201);
  return {
    ...f,
    lawyer,
    staff,
    outsider,
    clientId: client.body.id,
    caseId: kase.body.id,
    clientEmail,
  };
}

const draft = (
  clientId: string,
  over: Partial<{ caseId: string | null; issueDate: string; dueDate: string; vat: boolean }> = {},
) => ({
  clientId,
  caseId: null,
  issueDate: today,
  dueDate: addDays(today, 14),
  vat: true,
  note: 'Thank you for your instructions.',
  items: [
    { description: 'Professional fees: filing of claim', quantity: 1, unitPrice: '250,000' },
    { description: 'Court filing fees', quantity: '2', unitPrice: '7500.50' },
  ],
  ...over,
});

async function sendOne(c: Client, id: string, emailIt = false) {
  const res = await c.post(`/invoices/${id}/send`, { email: emailIt });
  expect(res.status).toBe(200);
  return res.body;
}

/** Waits for the worker to send an email (Send queues it, with retries). */
async function arrived(to: string, template: string, count = 1) {
  for (let i = 0; i < 60; i++) {
    const found = email.outbox.filter((m) => m.to === to && m.template === template);
    if (found.length >= count) return found;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no ${template} email to ${to}`);
}

describe('Totals', () => {
  it('works out lines, VAT and totals in kobo, half up, VAT on the subtotal', () => {
    expect(lineAmountKobo(1.5, 33_333)).toBe(50_000); // 49,999.5 → 50,000
    expect(vatKobo(50_300)).toBe(3_773); // 3,772.5 → 3,773
    expect(vatKobo(1)).toBe(0);
    expect(invoiceTotals([{ quantity: 3, unitPriceKobo: 1 }], true)).toEqual({
      lines: [3],
      subtotalKobo: 3,
      vatKobo: 0,
      totalKobo: 3,
    });
  });

  it('the API works out the totals itself and ignores any sent', async () => {
    const f = await setUp();
    const res = await f.admin.post('/invoices', { ...draft(f.clientId), totalKobo: 1 });
    expect(res.status).toBe(201);
    // 250,000.00 + 2 × 7,500.50 = 265,001.00; VAT 7.5% = 19,875.075 → 19,875.08
    expect(res.body).toMatchObject({
      number: null,
      status: 'DRAFT',
      subtotalKobo: 26_500_100,
      vatKobo: 1_987_508,
      totalKobo: 28_487_608,
      balanceKobo: 28_487_608,
      vatRateBp: 750,
    });
    expect(res.body.items.map((i: { amountKobo: number }) => i.amountKobo)).toEqual([
      25_000_000, 1_500_100,
    ]);
    const bad = await f.admin.post('/invoices', {
      ...draft(f.clientId),
      dueDate: addDays(today, -1),
      items: [{ description: '', quantity: 0, unitPrice: 'abc' }],
    });
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.fields ?? bad.body.error?.fields ?? {}).length).toBeGreaterThan(0);
  });
});

describe('Numbering', () => {
  it('gives a number at Send only: per firm, per year, with the prefix', async () => {
    const f = await setUp();
    const other = await setUp();
    const a = (await f.admin.post('/invoices', draft(f.clientId))).body;
    expect(a.number).toBeNull();
    expect((await sendOne(f.admin, a.id)).number).toBe(`INV-${year}-0001`);

    const settings = await f.admin.get('/invoices/settings');
    expect(settings.body.nextNumber).toBe(`INV-${year}-0002`);
    expect(
      (await f.admin.put('/invoices/settings', { ...settings.body, prefix: 'o' })).status,
    ).toBe(400);
    expect(
      (await f.admin.put('/invoices/settings', { ...settings.body, prefix: 'okf' })).body.prefix,
    ).toBe('OKF');
    const b = (await f.admin.post('/invoices', draft(f.clientId))).body;
    expect((await sendOne(f.admin, b.id)).number).toBe(`OKF-${year}-0002`);

    // Another firm starts at 1; the issue date's year decides the series.
    const c = (await other.admin.post('/invoices', draft(other.clientId))).body;
    expect((await sendOne(other.admin, c.id)).number).toBe(`INV-${year}-0001`);
    const last = (
      await f.admin.post(
        '/invoices',
        draft(f.clientId, { issueDate: `${year - 1}-12-30`, dueDate: `${year}-01-13` }),
      )
    ).body;
    expect((await sendOne(f.admin, last.id)).number).toBe(`OKF-${year - 1}-0001`);
  });

  it('never gives two invoices the same number when sent at once', async () => {
    const f = await setUp();
    const ids: string[] = [];
    for (let i = 0; i < 12; i++)
      ids.push((await f.admin.post('/invoices', draft(f.clientId))).body.id);
    const sent = await Promise.all(
      ids.map((id) => f.admin.post(`/invoices/${id}/send`, { email: false })),
    );
    expect(sent.every((r) => r.status === 200)).toBe(true);
    const numbers = sent.map((r) => r.body.number as string).sort();
    expect(new Set(numbers).size).toBe(12);
    expect(numbers[0]).toBe(`INV-${year}-0001`);
    expect(numbers[11]).toBe(`INV-${year}-0012`);
  });
});

describe('Locks, payments and statuses', () => {
  it('locks a sent invoice; cancelling keeps its number; payments move the status', async () => {
    const f = await setUp();
    const inv = (await f.admin.post('/invoices', draft(f.clientId, { vat: false }))).body;
    // A payment before Send is refused.
    const early = await f.admin.post(`/invoices/${inv.id}/payments`, {
      method: 'CASH',
      amount: '1000',
      paidOn: today,
    });
    expect(early.status).toBe(409);
    const sent = await sendOne(f.admin, inv.id);
    expect(sent.status).toBe('SENT');
    expect(sent.issuer.firmName).toMatch(/^Firm /);
    expect((await f.admin.put(`/invoices/${inv.id}`, draft(f.clientId))).status).toBe(409);
    expect((await f.admin.delete(`/invoices/${inv.id}`)).status).toBe(409);
    expect((await f.admin.post(`/invoices/${inv.id}/send`, { email: false })).status).toBe(409);

    const pay = (body: object) => f.admin.post(`/invoices/${inv.id}/payments`, body);
    // Total 265,001.00
    expect(
      (await pay({ method: 'BANK_TRANSFER', amount: '265,001.01', paidOn: today })).status,
    ).toBe(400);
    expect(
      (await pay({ method: 'WITHHOLDING_TAX', amount: '26500.10', paidOn: today })).status,
    ).toBe(400);
    expect((await pay({ method: 'CASH', amount: '10', paidOn: addDays(today, 1) })).status).toBe(
      400,
    );
    const wht = await pay({
      method: 'WITHHOLDING_TAX',
      amount: '26,500.10',
      paidOn: today,
      reference: 'WHT/2027/0042',
    });
    expect(wht.status).toBe(201);
    expect(wht.body).toMatchObject({
      status: 'PART_PAID',
      paidKobo: 2_650_010,
      balanceKobo: 23_850_090,
    });
    expect(wht.body.payments[0]).toMatchObject({
      method: 'WITHHOLDING_TAX',
      reference: 'WHT/2027/0042',
      recordedByName: 'Ada Admin',
      reversed: null,
    });
    // Can't cancel while payments stand.
    expect((await f.admin.post(`/invoices/${inv.id}/cancel`, {})).status).toBe(409);

    const rest = await pay({
      method: 'BANK_TRANSFER',
      amount: '238500.90',
      paidOn: today,
      reference: 'GTB-1',
    });
    expect(rest.body).toMatchObject({ status: 'PAID', balanceKobo: 0 });
    expect(rest.body.can.recordPayment).toBe(false);
    expect((await pay({ method: 'CASH', amount: '1', paidOn: today })).status).toBe(409);

    // A wrong payment is reversed with a note, never deleted.
    const wrong = rest.body.payments[1].id;
    expect(
      (await f.admin.post(`/invoices/${inv.id}/payments/${wrong}/reverse`, { note: '' })).status,
    ).toBe(400);
    const rev = await f.admin.post(`/invoices/${inv.id}/payments/${wrong}/reverse`, {
      note: 'Recorded against the wrong invoice',
    });
    expect(rev.status).toBe(200);
    expect(rev.body.status).toBe('PART_PAID');
    expect(rev.body.payments).toHaveLength(2);
    expect(rev.body.payments[1].reversed).toMatchObject({ byName: 'Ada Admin' });
    expect(
      (await f.admin.post(`/invoices/${inv.id}/payments/${wrong}/reverse`, { note: 'again' }))
        .status,
    ).toBe(409);
    await f.admin.post(`/invoices/${inv.id}/payments/${wht.body.payments[0].id}/reverse`, {
      note: 'Undo',
    });

    const cancelled = await f.admin.post(`/invoices/${inv.id}/cancel`, { reason: 'Wrong client' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({
      status: 'CANCELLED',
      number: sent.number,
      balanceKobo: 0,
    });
    expect(cancelled.body.cancelled).toMatchObject({ byName: 'Ada Admin', reason: 'Wrong client' });

    // Duplicate: a new draft, same items, dated today, no number.
    const copy = await f.admin.post(`/invoices/${inv.id}/duplicate`, {});
    expect(copy.status).toBe(201);
    expect(copy.body).toMatchObject({
      status: 'DRAFT',
      number: null,
      totalKobo: sent.totalKobo,
      issueDate: today,
    });
    expect(copy.body.items).toHaveLength(2);
  });

  it('drafts go to trash (Admins only) and come back', async () => {
    const f = await setUp();
    const inv = (await f.lawyer.person.post('/invoices', draft(f.clientId))).body;
    expect((await f.lawyer.person.delete(`/invoices/${inv.id}`)).status).toBe(403);
    expect((await f.admin.delete(`/invoices/${inv.id}`)).status).toBe(204);
    expect((await f.admin.get(`/invoices/${inv.id}`)).status).toBe(404);
    const trash = await f.admin.get('/trash');
    expect(trash.body.invoices.map((i: { id: string }) => i.id)).toEqual([inv.id]);
    expect(trash.body.invoices[0].name).toBe('Draft invoice for Okoro Holdings');
    expect((await f.admin.post(`/trash/invoices/${inv.id}/restore`)).status).toBe(204);
    expect((await f.admin.get(`/invoices/${inv.id}`)).status).toBe(200);
  });
});

describe('Sending by email, the PDF and the daily job', () => {
  it('emails the client with the PDF; the PDF route returns a PDF', async () => {
    const f = await setUp();
    await f.admin.put('/invoices/settings', {
      prefix: 'OKF',
      bankName: 'GTBank',
      bankAccountName: 'Okafor & Co',
      bankAccountNumber: '0123456789',
      taxId: '12345678-0001',
      dueDays: 14,
      vatDefault: true,
      footer: 'Thank you.',
      reminders: true,
      staffInvoices: false,
    });
    const inv = (await f.admin.post('/invoices', draft(f.clientId, { caseId: f.caseId }))).body;
    const pdfDraft = await f.admin.get(`/invoices/${inv.id}/pdf`);
    expect(pdfDraft.status).toBe(200);
    expect(pdfDraft.headers['content-type']).toBe('application/pdf');
    const sent = await sendOne(f.admin, inv.id, true);
    const [mail] = await arrived(f.clientEmail, 'invoice.sent');
    expect(mail!.subject).toBe(`Invoice ${sent.number} from ${sent.issuer.firmName}`);
    expect(mail!.attachments).toEqual([`${sent.number}.pdf`]);
    expect(mail!.text).toContain('Account number: 0123456789');
    await expectRepliesToFirm(mail);
    const pdf = await f.admin.get(`/invoices/${inv.id}/pdf`);
    const bytes = Buffer.isBuffer(pdf.body) ? pdf.body : Buffer.from(pdf.text ?? '');
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    // Sending by email needs the client's email.
    const noMail = await f.admin.post('/clients', { type: 'INDIVIDUAL', name: 'No Email' });
    const d2 = (await f.admin.post('/invoices', draft(noMail.body.id))).body;
    expect((await f.admin.post(`/invoices/${d2.id}/send`, { email: true })).status).toBe(409);
    expect((await f.admin.post(`/invoices/${d2.id}/send`, { email: false })).status).toBe(200);
  });

  it('marks overdue invoices and sends at most 3 reminders: day 1, 8 and 15', async () => {
    const f = await setUp();
    const overdue = app.get(OverdueService);
    const due = addDays(today, -1);
    const inv = (
      await f.admin.post(
        '/invoices',
        draft(f.clientId, { issueDate: addDays(today, -15), dueDate: due }),
      )
    ).body;
    const sent = await sendOne(f.admin, inv.id);
    expect(sent.status).toBe('OVERDUE'); // worked out live, before the job runs
    const stopped = (
      await f.admin.post(
        '/invoices',
        draft(f.clientId, { issueDate: addDays(today, -15), dueDate: due }),
      )
    ).body;
    await sendOne(f.admin, stopped.id);
    expect(
      (await f.admin.put(`/invoices/${stopped.id}/reminders`, { off: true })).body.remindersOff,
    ).toBe(true);
    const notYet = (await f.admin.post('/invoices', draft(f.clientId, { dueDate: today }))).body;
    await sendOne(f.admin, notYet.id); // due today: not overdue

    const reminders = () =>
      email.outbox.filter(
        (m) => m.to === f.clientEmail && m.template === 'invoice.overdue-reminder',
      );
    const at = (days: number) => new Date(Date.now() + days * 864e5);
    await overdue.run(at(0));
    expect((await unscoped.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe(
      'OVERDUE',
    );
    expect((await unscoped.invoice.findUniqueOrThrow({ where: { id: notYet.id } })).status).toBe(
      'SENT',
    );
    expect(reminders()).toHaveLength(1);
    expect(reminders()[0]!.attachments).toEqual([`${sent.number}.pdf`]);
    await expectRepliesToFirm(reminders()[0]);
    await overdue.run(at(0)); // same day again: nothing more
    await overdue.run(at(3));
    expect(reminders()).toHaveLength(1);
    await overdue.run(at(7)); // 8 days overdue
    expect(reminders()).toHaveLength(2);
    await overdue.run(at(14)); // 15 days overdue
    await overdue.run(at(30));
    await overdue.run(at(60));
    expect(reminders()).toHaveLength(3);
    // Stop reminders was respected; the notYet invoice became overdue later and got its first.
    const rows = await unscoped.invoice.findMany({
      where: { id: { in: [stopped.id, notYet.id] } },
    });
    expect(rows.find((r) => r.id === stopped.id)!.remindersSent).toBe(0);
    expect(rows.find((r) => r.id === notYet.id)!.remindersSent).toBe(3);

    // A payment in full stops the reminders; the firm switch stops them all.
    const g = await setUp();
    const late = (
      await g.admin.post(
        '/invoices',
        draft(g.clientId, { issueDate: addDays(today, -15), dueDate: due }),
      )
    ).body;
    await sendOne(g.admin, late.id);
    const s = (await g.admin.get('/invoices/settings')).body;
    await g.admin.put('/invoices/settings', { ...s, reminders: false });
    await overdue.run(at(0));
    expect(
      email.outbox.filter(
        (m) => m.to === g.clientEmail && m.template === 'invoice.overdue-reminder',
      ),
    ).toHaveLength(0);
    const audit = await g.admin.get('/audit?area=firm');
    expect(audit.body.entries.map((e: { action: string }) => e.action)).toContain(
      'firm.invoice_reminders_off',
    );
  });
});

describe('Who sees invoices', () => {
  it('Admins all; Lawyers their cases and their own no-case invoices; Staff none unless allowed', async () => {
    const f = await setUp();
    const onCase = (await f.admin.post('/invoices', draft(f.clientId, { caseId: f.caseId }))).body;
    const adminNoCase = (await f.admin.post('/invoices', draft(f.clientId))).body;
    const lawyerNoCase = (await f.lawyer.person.post('/invoices', draft(f.clientId))).body;
    const ids = async (c: Client) =>
      (await c.get('/invoices')).body.invoices.map((i: { id: string }) => i.id).sort();

    expect(await ids(f.admin)).toEqual([onCase.id, adminNoCase.id, lawyerNoCase.id].sort());
    expect(await ids(f.lawyer.person)).toEqual([onCase.id, lawyerNoCase.id].sort());
    expect(await ids(f.outsider.person)).toEqual([]);
    expect((await f.outsider.person.get(`/invoices/${onCase.id}`)).status).toBe(404);
    expect((await f.outsider.person.get(`/invoices/${onCase.id}/pdf`)).status).toBe(404);
    expect(
      (await f.outsider.person.post(`/invoices/${onCase.id}/send`, { email: false })).status,
    ).toBe(404);
    // An unassigned Lawyer can't put an invoice on the case either.
    expect(
      (await f.outsider.person.post('/invoices', draft(f.clientId, { caseId: f.caseId }))).status,
    ).toBe(400);
    expect((await f.outsider.person.get(`/invoices?caseId=${f.caseId}`)).body.invoices).toEqual([]);

    // Staff: nothing by default.
    expect((await f.staff.person.get('/invoices')).status).toBe(403);
    expect((await f.staff.person.get(`/invoices/${onCase.id}`)).status).toBe(403);
    const me = await f.staff.person.get('/firms/current');
    expect(me.body.invoiceAccess).toBe('NONE');

    // The Admin lets Staff view invoices and record payments (audited).
    const s = (await f.admin.get('/invoices/settings')).body;
    expect(
      (await f.lawyer.person.put('/invoices/settings', { ...s, staffInvoices: true })).status,
    ).toBe(403);
    expect((await f.admin.put('/invoices/settings', { ...s, staffInvoices: true })).status).toBe(
      200,
    );
    expect((await f.staff.person.get('/firms/current')).body.invoiceAccess).toBe('PAYMENTS');
    expect(await ids(f.staff.person)).toEqual([]); // drafts stay hidden from Staff
    await sendOne(f.admin, onCase.id);
    await sendOne(f.admin, adminNoCase.id);
    expect(await ids(f.staff.person)).toEqual([onCase.id]); // their case only
    const view = await f.staff.person.get(`/invoices/${onCase.id}`);
    expect(view.body.can).toMatchObject({
      recordPayment: true,
      cancel: false,
      send: false,
      duplicate: false,
    });
    const paid = await f.staff.person.post(`/invoices/${onCase.id}/payments`, {
      method: 'CASH',
      amount: '1000',
      paidOn: today,
    });
    expect(paid.status).toBe(201);
    expect(paid.body.payments[0].recordedByName).toBe('Sade Staff');
    // Staff never create, send, cancel or duplicate.
    expect(
      (await f.staff.person.post('/invoices', draft(f.clientId, { caseId: f.caseId }))).status,
    ).toBe(403);
    expect((await f.staff.person.post(`/invoices/${onCase.id}/cancel`, {})).status).toBe(403);
    expect((await f.staff.person.post(`/invoices/${onCase.id}/duplicate`, {})).status).toBe(403);
    expect((await f.staff.person.post(`/invoices/${onCase.id}/email`, {})).status).toBe(403);
    expect((await f.staff.person.get(`/invoices/${adminNoCase.id}`)).status).toBe(404);

    const audit = await f.admin.get('/audit?area=invoices');
    const payment = audit.body.entries.find(
      (e: { action: string }) => e.action === 'invoice.payment_recorded',
    );
    expect(payment.details).toEqual(['Status: Sent → Part-paid', 'Amount: ₦1,000.00', 'How: Cash']);
    expect(payment.record).toMatchObject({ kind: 'invoice', href: `/invoices/${onCase.id}` });
    const firmLog = await f.admin.get('/audit?area=firm');
    expect(firmLog.body.entries.map((e: { action: string }) => e.action)).toContain(
      'firm.staff_invoices_on',
    );
  });

  it('Billing access: chosen Staff see every sent invoice in the firm and record payments, nothing more', async () => {
    const f = await setUp();
    const b = await setUp(); // another firm, for isolation
    const biller = await h.join(f.admin, f.slug, 'STAFF', 'Kemi Accounts'); // on no case
    const onCase = (await f.admin.post('/invoices', draft(f.clientId, { caseId: f.caseId }))).body;
    const noCase = (await f.admin.post('/invoices', draft(f.clientId))).body;
    const lawyers = (await f.lawyer.person.post('/invoices', draft(f.clientId))).body;
    const stillDraft = (await f.admin.post('/invoices', draft(f.clientId))).body;
    for (const i of [onCase, noCase, lawyers]) await sendOne(f.admin, i.id);
    const otherFirm = (await b.admin.post('/invoices', draft(b.clientId))).body;
    await sendOne(b.admin, otherFirm.id);
    const ids = async (c: Client) =>
      (await c.get('/invoices')).body.invoices.map((i: { id: string }) => i.id).sort();
    const grant = (by: Client, on: boolean, id = biller.membershipId) =>
      by.put(`/members/${id}/billing-access`, { on });

    // Without it (and with the firm switch off) Staff see nothing.
    expect((await biller.person.get('/invoices')).status).toBe(403);
    // Only an Admin grants it, and only to Staff.
    expect((await grant(f.lawyer.person, true)).status).toBe(403);
    expect((await grant(biller.person, true)).status).toBe(403);
    expect((await grant(f.admin, true, f.lawyer.membershipId)).status).toBe(409);
    expect((await grant(b.admin, true)).status).toBe(404); // another firm's member
    expect((await grant(f.admin, true)).status).toBe(204);
    const members = (await f.admin.get('/members')).body.members as {
      membershipId: string;
      billingAccess: boolean;
    }[];
    expect(members.find((m) => m.membershipId === biller.membershipId)?.billingAccess).toBe(true);
    expect(members.find((m) => m.membershipId === f.staff.membershipId)?.billingAccess).toBe(false);

    // Every sent invoice in the firm (any case, no case, anyone's); never drafts or other firms.
    expect((await biller.person.get('/firms/current')).body.invoiceAccess).toBe('BILLING');
    expect(await ids(biller.person)).toEqual([onCase.id, noCase.id, lawyers.id].sort());
    expect((await biller.person.get(`/invoices/${stillDraft.id}`)).status).toBe(404);
    expect((await biller.person.get(`/invoices/${otherFirm.id}`)).status).toBe(404);
    expect((await biller.person.get(`/invoices?clientId=${b.clientId}`)).body.invoices).toEqual([]);
    // Other Staff keep the case-scoped rule.
    expect((await f.staff.person.get('/invoices')).status).toBe(403);

    // Record a payment: yes. Create, edit, send, cancel, duplicate, email, reminders: no.
    const view = (await biller.person.get(`/invoices/${onCase.id}`)).body;
    expect(view.can).toMatchObject({
      recordPayment: true,
      reversePayment: true,
      send: false,
      cancel: false,
      duplicate: false,
      email: false,
      stopReminders: false,
      openCase: false, // not their case: the link isn't offered
    });
    expect((await f.lawyer.person.get(`/invoices/${onCase.id}`)).body.can.openCase).toBe(true);
    const paid = await biller.person.post(`/invoices/${noCase.id}/payments`, {
      method: 'BANK_TRANSFER',
      amount: '500',
      paidOn: today,
      reference: 'TRF-1',
    });
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    expect(paid.body.payments[0].recordedByName).toBe('Kemi Accounts');
    expect(
      (
        await biller.person.post(
          `/invoices/${noCase.id}/payments/${paid.body.payments[0].id}/reverse`,
          {
            note: 'Wrong invoice',
          },
        )
      ).status,
    ).toBe(200);
    expect((await biller.person.post('/invoices', draft(f.clientId))).status).toBe(403);
    expect((await biller.person.put(`/invoices/${stillDraft.id}`, draft(f.clientId))).status).toBe(
      403,
    );
    expect(
      (await biller.person.post(`/invoices/${stillDraft.id}/send`, { email: false })).status,
    ).toBe(403);
    expect((await biller.person.post(`/invoices/${onCase.id}/cancel`, {})).status).toBe(403);
    expect((await biller.person.post(`/invoices/${onCase.id}/duplicate`, {})).status).toBe(403);
    expect((await biller.person.post(`/invoices/${onCase.id}/email`, {})).status).toBe(403);
    expect(
      (await biller.person.put(`/invoices/${onCase.id}/reminders`, { off: true })).status,
    ).toBe(403);
    // Billing access doesn't open cases.
    expect((await biller.person.get(`/cases/${f.caseId}`)).status).toBe(404);
    expect((await biller.person.get('/cases')).body.cases).toEqual([]);

    // Audited both ways; a role change clears it.
    expect((await grant(f.admin, false)).status).toBe(204);
    expect((await biller.person.get('/invoices')).status).toBe(403);
    await grant(f.admin, true);
    expect(
      (await f.admin.patch(`/members/${biller.membershipId}/role`, { role: 'LAWYER' })).status,
    ).toBe(204);
    await f.admin.patch(`/members/${biller.membershipId}/role`, { role: 'STAFF' });
    expect((await biller.person.get('/firms/current')).body.invoiceAccess).toBe('NONE');
    const log = (await f.admin.get('/audit?area=members')).body.entries as {
      action: string;
      details: string[];
    }[];
    expect(
      log.filter((e) => e.action.startsWith('member.billing_access')).map((e) => e.action),
    ).toEqual([
      'member.billing_access_on',
      'member.billing_access_off',
      'member.billing_access_on',
    ]);
  });

  it('a client’s and a case’s History include their invoices, from draft to paid', async () => {
    const f = await setUp();
    const other = (await f.admin.post('/clients', { type: 'INDIVIDUAL', name: 'Ada Other' })).body;
    const inv = (await f.admin.post('/invoices', draft(f.clientId, { caseId: f.caseId }))).body;
    const noCase = (await f.admin.post('/invoices', draft(f.clientId))).body;
    const elsewhere = (await f.admin.post('/invoices', draft(other.id))).body;
    await sendOne(f.admin, inv.id);
    await f.admin.post(`/invoices/${inv.id}/payments`, {
      method: 'CASH',
      amount: '1000',
      paidOn: today,
    });
    const history = async (record: string, id: string) =>
      (
        (await f.admin.get(`/audit?record=${record}&recordId=${id}`)).body.entries as {
          action: string;
          record: { id: string } | null;
        }[]
      )
        .filter((e) => e.action.startsWith('invoice.'))
        .map(
          (e) =>
            `${e.action} ${e.record?.id === inv.id ? 'inv' : e.record?.id === noCase.id ? 'noCase' : 'other'}`,
        );

    expect((await history('client', f.clientId)).sort()).toEqual(
      [
        'invoice.created inv',
        'invoice.created noCase',
        'invoice.sent inv',
        'invoice.payment_recorded inv',
      ].sort(),
    );
    expect((await history('case', f.caseId)).sort()).toEqual(
      ['invoice.created inv', 'invoice.sent inv', 'invoice.payment_recorded inv'].sort(),
    );
    expect(await history('client', other.id)).toEqual(['invoice.created other']);
    expect(elsewhere.id).toBeTruthy();
  });

  it('firm isolation: another firm can never read, change, pay or use them', async () => {
    const a = await setUp();
    const b = await setUp();
    const inv = (await a.admin.post('/invoices', draft(a.clientId, { caseId: a.caseId }))).body;
    await sendOne(a.admin, inv.id);
    expect((await b.admin.get(`/invoices/${inv.id}`)).status).toBe(404);
    expect((await b.admin.get(`/invoices/${inv.id}/pdf`)).status).toBe(404);
    expect((await b.admin.put(`/invoices/${inv.id}`, draft(b.clientId))).status).toBe(404);
    expect(
      (
        await b.admin.post(`/invoices/${inv.id}/payments`, {
          method: 'CASH',
          amount: '1',
          paidOn: today,
        })
      ).status,
    ).toBe(404);
    expect((await b.admin.post(`/invoices/${inv.id}/cancel`, {})).status).toBe(404);
    expect((await b.admin.post(`/invoices/${inv.id}/duplicate`, {})).status).toBe(404);
    expect((await b.admin.delete(`/invoices/${inv.id}`)).status).toBe(404);
    expect((await b.admin.get('/invoices')).body.invoices).toEqual([]);
    expect((await b.admin.get(`/invoices?q=INV`)).body.invoices).toEqual([]);
    // Firm A's client and case can't be used on firm B's invoices.
    expect((await b.admin.post('/invoices', draft(a.clientId))).status).toBe(400);
    expect((await b.admin.post('/invoices', draft(b.clientId, { caseId: a.caseId }))).status).toBe(
      400,
    );
    expect((await b.admin.post(`/trash/invoices/${inv.id}/restore`)).status).toBe(404);
  });
});
