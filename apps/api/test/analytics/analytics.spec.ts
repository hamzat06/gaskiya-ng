import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  addDays,
  type CaseStatus,
  type CaseType,
  cleanUp,
  lagosDateKey,
  lagosInstant,
  presetRange,
  previousRange,
} from '@gaskiya/shared';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import type { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers } from '../helpers/firms.js';
import { readXlsx, sheetRows } from '../helpers/xlsx.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  await resetDatabase();
});
afterAll(async () => {
  await app?.close();
});

// ───────────── Data, written straight to the test database with explicit firm ids ─────────────

const today = lagosDateKey();
const period = presetRange('LAST_3_MONTHS', today);
const previous = previousRange(period);
const firstOfMonth = `${today.slice(0, 7)}-01`;
const lastMonthEnd = addDays(firstOfMonth, -1);
const qs = (p = period) => `from=${p.from}&to=${p.to}`;
const at = (key: string, time = '10:00') => lagosInstant(key, time);

let n = 0;
const court = (name: string) =>
  unscoped.court.create({
    data: {
      state: 'Lagos',
      courtType: 'HIGH_COURT',
      division: `Analytics ${Date.now()}-${++n}`,
      name,
    },
  });
const client = (firmId: string, name: string) =>
  unscoped.client.create({ data: { firmId, type: 'CORPORATE', name, nameNorm: cleanUp(name) } });

async function kase(
  firmId: string,
  clientId: string,
  o: {
    createdAt: Date;
    status?: CaseStatus;
    closedAt?: Date;
    estimated?: boolean;
    imported?: boolean;
    caseType?: CaseType;
    courtId?: string | null;
    trashed?: boolean;
    assign?: string[];
  },
) {
  const c = await unscoped.case.create({
    data: {
      firmId,
      clientId,
      title: `Case ${++n}`,
      caseType: o.caseType ?? 'CIVIL',
      status: o.status ?? (o.closedAt ? 'CLOSED' : 'ACTIVE'),
      closedAt: o.closedAt ?? null,
      closedAtEstimated: o.estimated ?? false,
      importId: o.imported ? randomUUID() : null,
      courtId: o.courtId ?? null,
      createdAt: o.createdAt,
      deletedAt: o.trashed ? new Date() : null,
    },
  });
  for (const membershipId of o.assign ?? [])
    await unscoped.caseAssignment.create({ data: { firmId, caseId: c.id, membershipId } });
  return c;
}

function hearing(
  firmId: string,
  caseId: string,
  date: string,
  o: { outcome?: boolean; adjourned?: boolean; cancelled?: boolean } = {},
) {
  const done = o.outcome || o.adjourned;
  return unscoped.hearing.create({
    data: {
      firmId,
      caseId,
      date: new Date(`${date}T00:00:00Z`),
      startsAt: at(date, '09:00'),
      purpose: 'HEARING',
      createdByName: 'Test',
      outcome: done ? 'Heard' : null,
      outcomeRecordedAt: done ? new Date() : null,
      adjournmentReason: o.adjourned ? 'The court did not sit' : null,
      cancelledAt: o.cancelled ? new Date() : null,
    },
  });
}

async function invoice(
  firmId: string,
  clientId: string,
  o: {
    issueDate: string;
    dueDate?: string;
    totalKobo: number;
    vatKobo?: number;
    status?: 'DRAFT' | 'SENT' | 'PART_PAID' | 'PAID' | 'OVERDUE' | 'CANCELLED';
    paidKobo?: number;
  },
) {
  const seq = ++n;
  const status = o.status ?? 'SENT';
  return unscoped.invoice.create({
    data: {
      firmId,
      clientId,
      status,
      number: status === 'DRAFT' ? null : `T-${seq}`,
      year: status === 'DRAFT' ? null : 2026,
      seq: status === 'DRAFT' ? null : seq,
      issueDate: new Date(`${o.issueDate}T00:00:00Z`),
      dueDate: new Date(`${o.dueDate ?? o.issueDate}T00:00:00Z`),
      subtotalKobo: BigInt(o.totalKobo - (o.vatKobo ?? 0)),
      vatKobo: BigInt(o.vatKobo ?? 0),
      totalKobo: BigInt(o.totalKobo),
      amountPaidKobo: BigInt(o.paidKobo ?? 0),
      createdByName: 'Test',
      sentAt: status === 'DRAFT' ? null : new Date(),
    },
  });
}

const payment = (
  firmId: string,
  invoiceId: string,
  amountKobo: number,
  paidOn: string,
  method: 'BANK_TRANSFER' | 'CASH' | 'WITHHOLDING_TAX' = 'BANK_TRANSFER',
  reversed = false,
) =>
  unscoped.payment.create({
    data: {
      firmId,
      invoiceId,
      amountKobo: BigInt(amountKobo),
      method,
      paidOn: new Date(`${paidOn}T00:00:00Z`),
      recordedByName: 'Test',
      reversedAt: reversed ? new Date() : null,
      reversedByName: reversed ? 'Test' : null,
    },
  });

/** A firm with a Lawyer, a Staff member and a Staff member with Billing access. */
async function setUp() {
  const f = await h.newFirm();
  const lawyer = await h.join(f.admin, f.slug, 'LAWYER', 'Bola Lawyer');
  const staff = await h.join(f.admin, f.slug, 'STAFF', 'Chi Staff');
  const billing = await h.join(f.admin, f.slug, 'STAFF', 'Dayo Billing');
  await unscoped.membership.update({
    where: { id: billing.membershipId },
    data: { billingAccess: true },
  });
  return { ...f, firmId: f.firm.id, lawyer, staff, billing };
}

const get = async (c: Client, path: string, status = 200) => {
  const res = await c.get(path);
  expect(res.status, `${path}: ${JSON.stringify(res.body)}`).toBe(status);
  return res.body;
};

// ───────────────────────────── Who sees what ─────────────────────────────

describe('Analytics: who sees what', () => {
  it('Admins see every section; Staff with Billing access only Money; Lawyers and other Staff nothing', async () => {
    const f = await setUp();
    expect((await get(f.admin, '/analytics/access')).sections).toEqual([
      'CASES',
      'HEARINGS',
      'WORKLOAD',
      'MONEY',
    ]);
    for (const s of ['cases', 'hearings', 'money']) await get(f.admin, `/analytics/${s}?${qs()}`);
    await get(f.admin, '/analytics/workload');

    expect((await get(f.billing.person, '/analytics/access')).sections).toEqual(['MONEY']);
    await get(f.billing.person, `/analytics/money?${qs()}`);
    for (const s of ['cases', 'hearings'])
      expect((await get(f.billing.person, `/analytics/${s}?${qs()}`, 403)).error.code).toBe(
        'FORBIDDEN',
      );
    await get(f.billing.person, '/analytics/workload', 403);

    for (const who of [f.lawyer.person, f.staff.person]) {
      expect((await get(who, '/analytics/access', 403)).error.code).toBe('FORBIDDEN');
      for (const s of ['cases', 'hearings', 'money'])
        await get(who, `/analytics/${s}?${qs()}`, 403);
      await get(who, '/analytics/workload', 403);
      await get(who, `/analytics/export?${qs()}`, 403);
    }
  });

  it('Pro and Enterprise and the trial; lower plans are refused with PLAN_REQUIRED', async () => {
    const f = await setUp();
    await get(f.admin, `/analytics/cases?${qs()}`); // the trial
    for (const plan of ['SOLO', 'CHAMBERS', 'FIRM'] as const) {
      await unscoped.firm.update({
        where: { id: f.firmId },
        data: { plan, subscriptionStatus: 'ACTIVE' },
      });
      const body = await get(f.admin, `/analytics/cases?${qs()}`, 403);
      expect(body.error.code).toBe('PLAN_REQUIRED');
      expect(body.error.message).toContain('Pro plan');
      expect((await get(f.billing.person, `/analytics/money?${qs()}`, 403)).error.code).toBe(
        'PLAN_REQUIRED',
      );
    }
    for (const plan of ['PRO', 'ENTERPRISE'] as const) {
      await unscoped.firm.update({
        where: { id: f.firmId },
        data: { plan, subscriptionStatus: 'ACTIVE' },
      });
      await get(f.admin, `/analytics/cases?${qs()}`);
      await get(f.billing.person, `/analytics/money?${qs()}`);
    }
  });

  it('checks the period: real dates, start before end, 12 months at most, not after today', async () => {
    const f = await setUp();
    const bad = async (query: string, field: string) => {
      const body = await get(f.admin, `/analytics/cases?${query}`, 400);
      expect(Object.keys(body.error.fields)).toContain(field);
    };
    await bad(`from=${today}&to=${addDays(today, -1)}`, 'to');
    await bad(`from=${addDays(today, -400)}&to=${today}`, 'to');
    await bad(`from=${today}&to=${addDays(today, 1)}`, 'to');
    await bad(`from=2026-02-30&to=${today}`, 'from');
    await get(f.admin, `/analytics/cases?from=${addDays(today, -365)}&to=${today}`);
  });
});

// ───────────────────────────── Cases ─────────────────────────────

describe('Analytics: cases', () => {
  it('new, closed, open, average time to close, and by type, court and lawyer', async () => {
    const f = await setUp();
    const c = await client(f.firmId, 'Adebayo Holdings Ltd');
    const ikeja = await court('High Court of Lagos State, Ikeja');
    const fhc = await court('Federal High Court, Lagos');
    const inPeriod = addDays(today, -20);
    const L = f.lawyer.membershipId;

    // Lagos month edges: 23:30 on the last day of last month, 00:30 on the 1st of this month.
    await kase(f.firmId, c.id, {
      createdAt: at(lastMonthEnd, '23:30'),
      caseType: 'COMMERCIAL',
      courtId: ikeja.id,
      assign: [L],
    });
    await kase(f.firmId, c.id, {
      createdAt: at(firstOfMonth, '00:30'),
      caseType: 'COMMERCIAL',
      courtId: ikeja.id,
    });
    await kase(f.firmId, c.id, {
      createdAt: at(inPeriod),
      caseType: 'LAND_PROPERTY',
      courtId: fhc.id,
      assign: [L, f.adminMembershipId],
    });
    // Imported in the period: not "new", but open in the period.
    await kase(f.firmId, c.id, { createdAt: at(inPeriod), imported: true });
    // Opened in the previous period, still open.
    await kase(f.firmId, c.id, { createdAt: at(addDays(previous.from, 3)) });
    // Closed in the period: 90 days after opening (counts in the average) …
    await kase(f.firmId, c.id, {
      createdAt: at(addDays(today, -100)),
      closedAt: at(addDays(today, -10)),
    });
    // … an estimated closing date (left out of the average) …
    await kase(f.firmId, c.id, {
      createdAt: at(addDays(today, -300)),
      closedAt: at(addDays(today, -5)),
      estimated: true,
    });
    // … and an imported case closed in the app (no real opening date: left out of the average).
    await kase(f.firmId, c.id, {
      createdAt: at(addDays(today, -60)),
      closedAt: at(addDays(today, -3)),
      imported: true,
    });
    // Closed in the previous period.
    await kase(f.firmId, c.id, {
      createdAt: at(addDays(previous.from, -40)),
      closedAt: at(addDays(previous.from, 5)),
    });
    // In Trash: never counted.
    await kase(f.firmId, c.id, { createdAt: at(inPeriod), trashed: true });

    const a = await get(f.admin, `/analytics/cases?${qs()}`);
    expect(a.period).toEqual(period);
    expect(a.previous).toEqual(previous);
    expect(a.opened).toBe(3);
    expect(a.previousOpened).toBe(2); // the one still open and the one closed in the previous period
    expect(a.imported).toBe(2); // both imported cases were added in the period
    expect(a.closed).toBe(3);
    expect(a.previousClosed).toBe(1);
    expect(a.closedEstimated).toBe(1);
    expect(a.averageDaysToClose).toBe(90);
    expect(a.averageBasis).toBe(1);
    expect(a.openNow).toBe(5);
    const month = (m: string) => a.months.find((x: { month: string }) => x.month === m);
    expect(month(lastMonthEnd.slice(0, 7)).opened).toBeGreaterThanOrEqual(1);
    expect(month(firstOfMonth.slice(0, 7)).opened).toBeGreaterThanOrEqual(1);
    expect(a.months.reduce((s: number, m: { opened: number }) => s + m.opened, 0)).toBe(3);
    expect(a.months.map((m: { month: string }) => m.month)).toHaveLength(3);

    // Open at any time in the period: 3 new + imported + the older open one + 3 closed in it.
    const total = (rows: { count: number }[]) => rows.reduce((s, r) => s + r.count, 0);
    expect(total(a.byType)).toBe(8);
    expect(a.byType[0]).toEqual({ id: 'CIVIL', name: 'Civil', count: 5 });
    expect(a.byCourt).toEqual(
      expect.arrayContaining([
        { id: ikeja.id, name: 'High Court of Lagos State, Ikeja', count: 2 },
        { id: fhc.id, name: 'Federal High Court, Lagos', count: 1 },
        { id: null, name: 'No court', count: 5 },
      ]),
    );
    expect(a.byLawyer).toEqual([
      { id: L, name: 'Bola Lawyer', count: 2 },
      { id: f.adminMembershipId, name: 'Ada Admin', count: 1 },
      { id: null, name: 'Not assigned', count: 6 },
    ]);
  });

  it('closing a case records the date; reopening clears it; added already closed is estimated', async () => {
    const f = await setUp();
    const c = await f.admin.post('/clients', { type: 'INDIVIDUAL', name: 'Mrs Folake Adeyemi' });
    const body = { title: 'Adeyemi v. Okafor', caseType: 'CIVIL', clientId: c.body.id };
    const made = await f.admin.post('/cases', body);
    expect(made.status).toBe(201);
    const row = () => unscoped.case.findUniqueOrThrow({ where: { id: made.body.id } });
    expect((await row()).closedAt).toBeNull();

    const before = Date.now();
    expect(
      (await f.admin.put(`/cases/${made.body.id}`, { ...body, status: 'CLOSED' })).status,
    ).toBe(200);
    const closed = await row();
    expect(closed.closedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(closed.closedAtEstimated).toBe(false);

    expect(
      (await f.admin.put(`/cases/${made.body.id}`, { ...body, status: 'ACTIVE' })).status,
    ).toBe(200);
    expect(await row()).toMatchObject({ closedAt: null, closedAtEstimated: false });

    const old = await f.admin.post('/cases', {
      ...body,
      title: 'An old closed matter',
      status: 'CLOSED',
    });
    expect(await unscoped.case.findUniqueOrThrow({ where: { id: old.body.id } })).toMatchObject({
      status: 'CLOSED',
      closedAtEstimated: true,
    });
  });
});

// ───────────────────────────── Hearings and workload ─────────────────────────────

describe('Analytics: hearings and workload', () => {
  it('hearings per month, adjourned share, missing outcomes, the next 30 days and busiest courts', async () => {
    const f = await setUp();
    const c = await client(f.firmId, 'Harbour Point Estates Ltd');
    const ikeja = await court('High Court of Lagos State, Ikeja');
    const a = await kase(f.firmId, c.id, {
      createdAt: at(addDays(today, -200)),
      courtId: ikeja.id,
      assign: [f.lawyer.membershipId],
    });
    const b = await kase(f.firmId, c.id, { createdAt: at(addDays(today, -200)) });
    const gone = await kase(f.firmId, c.id, { createdAt: at(addDays(today, -200)), trashed: true });

    await hearing(f.firmId, a.id, addDays(today, -30), { adjourned: true });
    await hearing(f.firmId, a.id, addDays(today, -20), { outcome: true });
    await hearing(f.firmId, a.id, addDays(today, -10), { adjourned: true });
    await hearing(f.firmId, b.id, addDays(today, -15)); // outcome missing
    await hearing(f.firmId, b.id, addDays(today, -12), { cancelled: true }); // never counted
    await hearing(f.firmId, gone.id, addDays(today, -11), { outcome: true }); // case in Trash
    await hearing(f.firmId, a.id, addDays(previous.from, 2), { adjourned: true });
    await hearing(f.firmId, a.id, addDays(previous.from, 4), { outcome: true });
    await hearing(f.firmId, a.id, addDays(today, 3)); // next 30 days (not in the period)
    await hearing(f.firmId, b.id, addDays(today, 29));
    await hearing(f.firmId, b.id, addDays(today, 30)); // just outside the 30 days
    await hearing(f.firmId, b.id, today);

    const r = await get(f.admin, `/analytics/hearings?${qs()}`);
    expect(r).toMatchObject({
      hearings: 5, // today's counts: the period ends today
      withOutcome: 3,
      adjourned: 2,
      previousHearings: 2,
      previousWithOutcome: 2,
      previousAdjourned: 1,
      missingNow: 1,
      next30Days: 3,
    });
    expect(r.months.reduce((s: number, m: { hearings: number }) => s + m.hearings, 0)).toBe(5);
    expect(r.busiestCourts).toEqual([
      { id: ikeja.id, name: 'High Court of Lagos State, Ikeja', count: 3 },
      { id: null, name: 'No court', count: 2 },
    ]);

    const w = await get(f.admin, '/analytics/workload');
    expect(w.asOf).toBe(today);
    expect(w.rows).toEqual([
      {
        id: f.lawyer.membershipId,
        name: 'Bola Lawyer',
        openCases: 1,
        hearingsNext30Days: 1,
        missingOutcomes: 0,
      },
      { id: null, name: 'Not assigned', openCases: 1, hearingsNext30Days: 2, missingOutcomes: 1 },
    ]);
  });
});

// ───────────────────────────── Money ─────────────────────────────

describe('Analytics: money', () => {
  it('billed with the stored VAT, cash received apart from withholding tax, outstanding, ageing, top clients', async () => {
    const f = await setUp();
    const x = await client(f.firmId, 'Okonkwo Family Trust');
    const y = await client(f.firmId, 'Kano Agro Exports Ltd');
    const d = (days: number) => addDays(today, -days);

    // Stored VAT that differs from 7.5% of the total on purpose: the stored figure is used.
    const i1 = await invoice(f.firmId, x.id, {
      issueDate: d(40),
      dueDate: d(10),
      totalKobo: 1_075_001,
      vatKobo: 75_001,
      status: 'PART_PAID',
      paidKobo: 500_000,
    });
    await payment(f.firmId, i1.id, 450_000, d(20));
    await payment(f.firmId, i1.id, 50_000, d(19), 'WITHHOLDING_TAX');
    await payment(f.firmId, i1.id, 99_999, d(18), 'CASH', true); // reversed: never counts
    await invoice(f.firmId, y.id, {
      issueDate: d(5),
      dueDate: today,
      totalKobo: 2_000_000,
      status: 'SENT',
    }); // due today: not yet due
    await invoice(f.firmId, y.id, {
      issueDate: d(70),
      dueDate: d(61),
      totalKobo: 300_000,
      status: 'OVERDUE',
    });
    await invoice(f.firmId, y.id, {
      issueDate: d(95),
      dueDate: d(91),
      totalKobo: 100_000,
      status: 'OVERDUE',
    }); // previous period
    await invoice(f.firmId, x.id, { issueDate: d(10), totalKobo: 900_000, status: 'DRAFT' }); // never counts
    await invoice(f.firmId, x.id, { issueDate: d(10), totalKobo: 800_000, status: 'CANCELLED' }); // never counts
    const paid = await invoice(f.firmId, x.id, {
      issueDate: d(100),
      totalKobo: 400_000,
      status: 'PAID',
      paidKobo: 400_000,
    });
    await payment(f.firmId, paid.id, 400_000, d(2)); // issued in the previous period, paid in this one

    const m = await get(f.admin, `/analytics/money?${qs()}`);
    const issuedInPeriod = 1_075_001 + 2_000_000 + 300_000;
    expect(m).toMatchObject({
      billedKobo: issuedInPeriod,
      billedVatKobo: 75_001,
      invoicesIssued: 3,
      receivedKobo: 450_000 + 400_000,
      withheldKobo: 50_000,
      outstandingKobo: 575_001 + 2_000_000 + 300_000 + 100_000,
      outstandingCount: 4,
      overdueCount: 3,
      settledKobo: 500_000,
    });
    expect(m.previousBilledKobo).toBe(100_000 + 400_000);
    expect(m.ageing).toEqual([
      { bucket: 'NOT_DUE', kobo: 2_000_000, count: 1 },
      { bucket: 'D1_30', kobo: 575_001, count: 1 },
      { bucket: 'D31_60', kobo: 0, count: 0 },
      { bucket: 'D61_90', kobo: 300_000, count: 1 },
      { bucket: 'D90_PLUS', kobo: 100_000, count: 1 },
    ]);
    expect(m.topClients).toEqual([
      {
        id: y.id,
        name: 'Kano Agro Exports Ltd',
        billedKobo: 2_300_000,
        outstandingKobo: 2_400_000,
      },
      { id: x.id, name: 'Okonkwo Family Trust', billedKobo: 1_075_001, outstandingKobo: 575_001 },
    ]);
    const sum = (k: 'billedKobo' | 'receivedKobo' | 'withheldKobo') =>
      m.months.reduce((s: number, r: Record<string, number>) => s + (r[k] ?? 0), 0);
    expect([sum('billedKobo'), sum('receivedKobo'), sum('withheldKobo')]).toEqual([
      issuedInPeriod,
      850_000,
      50_000,
    ]);

    // Staff with Billing access get exactly the same money figures.
    expect(await get(f.billing.person, `/analytics/money?${qs()}`)).toEqual(m);
  });

  it('a part-paid invoice with withholding tax: received, outstanding, ageing and "Settled so far"', async () => {
    const f = await setUp();
    const c = await f.admin.post('/clients', {
      type: 'CORPORATE',
      name: 'Lekki Gardens Residents Assoc.',
    });
    const issueDate = addDays(today, -50);
    const made = await f.admin.post('/invoices', {
      clientId: c.body.id,
      issueDate,
      dueDate: addDays(today, -40),
      vat: false,
      items: [{ description: 'Legal fees', quantity: 1, unitPrice: '100000' }],
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect((await f.admin.post(`/invoices/${made.body.id}/send`, { email: false })).status).toBe(
      200,
    );
    const pay = (body: object) => f.admin.post(`/invoices/${made.body.id}/payments`, body);
    expect(
      (await pay({ method: 'BANK_TRANSFER', amount: '45000', paidOn: addDays(today, -30) })).status,
    ).toBe(201);
    expect(
      (
        await pay({
          method: 'WITHHOLDING_TAX',
          amount: '5000',
          paidOn: addDays(today, -30),
          reference: 'WHT-0042',
        })
      ).status,
    ).toBe(201);
    expect((await unscoped.invoice.findUniqueOrThrow({ where: { id: made.body.id } })).status).toBe(
      'OVERDUE',
    );

    const m = await get(f.admin, `/analytics/money?${qs()}`);
    expect(m.billedKobo).toBe(10_000_000);
    expect(m.receivedKobo).toBe(4_500_000); // cash only
    expect(m.withheldKobo).toBe(500_000); // deducted, shown apart
    expect(m.outstandingKobo).toBe(5_000_000); // 100,000 − 45,000 − 5,000: deducted WHT isn't owed
    expect(m.ageing.find((a: { bucket: string }) => a.bucket === 'D31_60')).toEqual({
      bucket: 'D31_60',
      kobo: 5_000_000,
      count: 1,
    });
    expect(m.settledKobo).toBe(5_000_000); // cash + WHT: half of what was billed
  });
});

// ───────────────────────────── Firm isolation ─────────────────────────────

describe('Analytics: firm isolation', () => {
  it("firm A's figures, export and click-through lists never include firm B", async () => {
    const a = await setUp();
    const b = await setUp();
    const bc = await client(b.firmId, 'Secret Client of Firm B');
    const bk = await kase(b.firmId, bc.id, {
      createdAt: at(addDays(today, -5)),
      caseType: 'TAX',
      assign: [b.lawyer.membershipId],
    });
    await hearing(b.firmId, bk.id, addDays(today, -4), { adjourned: true });
    await hearing(b.firmId, bk.id, addDays(today, -3));
    await kase(b.firmId, bc.id, {
      createdAt: at(addDays(today, -50)),
      closedAt: at(addDays(today, -2)),
    });
    const bi = await invoice(b.firmId, bc.id, {
      issueDate: addDays(today, -6),
      totalKobo: 5_000_000,
      vatKobo: 348_837,
      status: 'PART_PAID',
      paidKobo: 1_000_000,
    });
    await payment(b.firmId, bi.id, 1_000_000, addDays(today, -1));

    const cases = await get(a.admin, `/analytics/cases?${qs()}`);
    expect([
      cases.opened,
      cases.closed,
      cases.openNow,
      cases.byType.length,
      cases.byCourt.length,
    ]).toEqual([0, 0, 0, 0, 0]);
    const hearings = await get(a.admin, `/analytics/hearings?${qs()}`);
    expect([hearings.hearings, hearings.missingNow, hearings.busiestCourts.length]).toEqual([
      0, 0, 0,
    ]);
    const work = await get(a.admin, '/analytics/workload');
    expect(work.rows.map((r: { name: string }) => r.name)).toEqual(['Bola Lawyer']);
    const money = await get(a.admin, `/analytics/money?${qs()}`);
    expect([
      money.billedKobo,
      money.receivedKobo,
      money.outstandingKobo,
      money.topClients.length,
    ]).toEqual([0, 0, 0, 0]);
    expect(await get(a.billing.person, `/analytics/money?${qs()}`)).toEqual(money);

    const file = await a.admin.download(`/analytics/export?${qs()}`);
    expect(file.status).toBe(200);
    const wb = await readXlsx(file.body);
    const everything = wb.worksheets.flatMap((ws) => sheetRows(wb, ws.name).flat()).join(' ');
    expect(everything).not.toContain('Secret Client of Firm B');
    expect(sheetRows(wb, 'Cases by type')).toHaveLength(1); // the header only
    expect(sheetRows(wb, 'Money').find((r) => r[0] === 'Billed (VAT included)')?.[1]).toBe('0');

    // The lists the charts open, with every new filter: nothing from firm B.
    const lists = [
      `/cases?caseType=TAX`,
      `/cases?openedFrom=${period.from}&openedTo=${today}`,
      `/cases?closedFrom=${period.from}&closedTo=${today}`,
      `/cases?activeFrom=${period.from}&activeTo=${today}&unassigned=1`,
      `/hearings?view=all&from=${period.from}&to=${today}&adjourned=1`,
      `/invoices?status=ISSUED&issuedFrom=${period.from}&issuedTo=${today}`,
      `/invoices?paidFrom=${period.from}&paidTo=${today}`,
      `/invoices?age=NOT_DUE`,
    ];
    for (const path of lists) {
      const body = await get(a.admin, path);
      const items = body.cases ?? body.hearings ?? body.invoices;
      expect(items, path).toHaveLength(0);
    }
  });
});

// ───────────────────────────── The lists behind the charts ─────────────────────────────

describe('Analytics: the lists behind the charts', () => {
  it('cases: opened (imported left out), closed, open in a period, type, open and unassigned; case access holds', async () => {
    const f = await setUp();
    const c = await client(f.firmId, 'Ibrahim & Sons Ltd');
    const L = f.lawyer.membershipId;
    const opened = await kase(f.firmId, c.id, {
      createdAt: at(addDays(today, -10)),
      caseType: 'TAX',
      assign: [L],
    });
    const imported = await kase(f.firmId, c.id, {
      createdAt: at(addDays(today, -10)),
      imported: true,
    });
    const closed = await kase(f.firmId, c.id, {
      createdAt: at(addDays(previous.from, -30)),
      closedAt: at(addDays(today, -7)),
    });
    const before = await kase(f.firmId, c.id, {
      createdAt: at(addDays(previous.from, -30)),
      closedAt: at(addDays(previous.from, 1)),
    });
    const ids = async (who: Client, path: string) =>
      (await get(who, path)).cases.map((x: { id: string }) => x.id).sort();
    const range = (k: string) => `${k}From=${period.from}&${k}To=${today}`;

    expect(await ids(f.admin, `/cases?${range('opened')}`)).toEqual([opened.id]);
    expect(await ids(f.admin, `/cases?${range('closed')}`)).toEqual([closed.id]);
    expect(await ids(f.admin, `/cases?${range('active')}`)).toEqual(
      [opened.id, imported.id, closed.id].sort(),
    );
    expect(await ids(f.admin, '/cases?caseType=TAX')).toEqual([opened.id]);
    expect(await ids(f.admin, '/cases?open=1')).toEqual([opened.id, imported.id].sort());
    expect(await ids(f.admin, '/cases?unassigned=1')).toEqual(
      [imported.id, closed.id, before.id].sort(),
    );
    // A Lawyer only ever sees their own cases, whatever the filter.
    expect(await ids(f.lawyer.person, `/cases?${range('active')}`)).toEqual([opened.id]);
    expect(await ids(f.lawyer.person, '/cases?unassigned=1')).toEqual([]);
    expect(await ids(f.staff.person, `/cases?${range('opened')}`)).toEqual([]);
  });

  it('hearings: any date in a range, cancelled left out, adjourned only', async () => {
    const f = await setUp();
    const c = await client(f.firmId, 'Ogun Cement Works Ltd');
    const k = await kase(f.firmId, c.id, { createdAt: at(addDays(today, -100)) });
    const adj = await hearing(f.firmId, k.id, addDays(today, -9), { adjourned: true });
    const heard = await hearing(f.firmId, k.id, addDays(today, -8), { outcome: true });
    const todays = await hearing(f.firmId, k.id, today);
    await hearing(f.firmId, k.id, addDays(today, -7), { cancelled: true });
    await hearing(f.firmId, k.id, addDays(today, 5));
    const ids = async (path: string) =>
      (await get(f.admin, path)).hearings.map((x: { id: string }) => x.id).sort();
    const range = `from=${period.from}&to=${today}`;
    expect(await ids(`/hearings?view=all&${range}`)).toEqual([adj.id, heard.id, todays.id].sort());
    expect(await ids(`/hearings?view=all&${range}&adjourned=1`)).toEqual([adj.id]);
    expect(await ids(`/hearings?view=all&${range}`)).toHaveLength(3);
    // An unassigned Lawyer sees none of them.
    expect((await get(f.lawyer.person, `/hearings?view=all&${range}`)).hearings).toHaveLength(0);
  });

  it('invoices: issued (drafts and cancelled left out), cash received in a range, ageing bucket', async () => {
    const f = await setUp();
    const c = await client(f.firmId, 'Mr Emeka Nwosu');
    const d = (days: number) => addDays(today, -days);
    const sent = await invoice(f.firmId, c.id, {
      issueDate: d(10),
      dueDate: d(45),
      totalKobo: 100_000,
    });
    const whtOnly = await invoice(f.firmId, c.id, {
      issueDate: d(12),
      dueDate: today,
      totalKobo: 100_000,
      status: 'PART_PAID',
      paidKobo: 5_000,
    });
    await payment(f.firmId, whtOnly.id, 5_000, d(3), 'WITHHOLDING_TAX');
    const paidCash = await invoice(f.firmId, c.id, {
      issueDate: d(200),
      totalKobo: 100_000,
      status: 'PAID',
      paidKobo: 100_000,
    });
    await payment(f.firmId, paidCash.id, 100_000, d(2));
    await invoice(f.firmId, c.id, { issueDate: d(10), totalKobo: 100_000, status: 'DRAFT' });
    await invoice(f.firmId, c.id, { issueDate: d(10), totalKobo: 100_000, status: 'CANCELLED' });
    const ids = async (who: Client, path: string) =>
      (await get(who, path)).invoices.map((x: { id: string }) => x.id).sort();

    expect(
      await ids(f.admin, `/invoices?status=ISSUED&issuedFrom=${period.from}&issuedTo=${today}`),
    ).toEqual([sent.id, whtOnly.id].sort());
    expect(await ids(f.admin, `/invoices?paidFrom=${period.from}&paidTo=${today}`)).toEqual([
      paidCash.id,
    ]);
    expect(await ids(f.admin, '/invoices?age=D31_60')).toEqual([sent.id]);
    expect(await ids(f.admin, '/invoices?age=NOT_DUE')).toEqual([whtOnly.id]);
    // Staff with Billing access reach the same lists; drafts stay hidden from them anyway.
    expect(await ids(f.billing.person, '/invoices?age=D31_60')).toEqual([sent.id]);
  });
});

// ───────────────────────────── Excel ─────────────────────────────

describe('Analytics: Excel', () => {
  it('the figures behind the charts, only the sections the person sees, audited', async () => {
    const f = await setUp();
    const c = await client(f.firmId, 'Mrs Folake Adeyemi');
    await kase(f.firmId, c.id, { createdAt: at(addDays(today, -3)), caseType: 'FAMILY' });
    const i = await invoice(f.firmId, c.id, {
      issueDate: addDays(today, -3),
      totalKobo: 12_345_678,
      vatKobo: 861_326,
      status: 'PART_PAID',
      paidKobo: 1_000_000,
    });
    await payment(f.firmId, i.id, 1_000_000, addDays(today, -1));

    const res = await f.admin.download(`/analytics/export?${qs()}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain(
      `gaskiya-analytics-${period.from}-to-${period.to}.xlsx`,
    );
    const wb = await readXlsx(res.body);
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      'Period',
      'Cases',
      'Cases per month',
      'Cases by type',
      'Cases by court',
      'Cases by lawyer',
      'Hearings',
      'Hearings per month',
      'Busiest courts',
      'Workload',
      'Money',
      'Money per month',
      'Outstanding by age',
      'Top clients',
    ]);
    expect(sheetRows(wb, 'Cases by type')).toContainEqual(['Family', '1']);
    const money = sheetRows(wb, 'Money');
    expect(money.find((r) => r[0] === 'Billed (VAT included)')?.[1]).toBe('123456.78');
    expect(money.find((r) => r[0] === 'VAT on those invoices')?.[1]).toBe('8613.26');
    expect(money.find((r) => r[0] === 'Received (cash)')?.[1]).toBe('10000');
    // Values only: no formulas anywhere.
    for (const ws of wb.worksheets)
      ws.eachRow((row) => row.eachCell((cell) => expect(cell.formula).toBeUndefined()));

    const staff = await f.billing.person.download(`/analytics/export?${qs()}`);
    expect(staff.status).toBe(200);
    const swb = await readXlsx(staff.body);
    expect(swb.worksheets.map((w) => w.name)).toEqual([
      'Period',
      'Money',
      'Money per month',
      'Outstanding by age',
      'Top clients',
    ]);

    const audit = await unscoped.auditLog.findMany({
      where: { firmId: f.firmId, action: 'export.analytics_downloaded' },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.map((a) => (a.changes as { sections: string[] }).sections)).toEqual([
      ['CASES', 'HEARINGS', 'WORKLOAD', 'MONEY'],
      ['MONEY'],
    ]);
  });
});
