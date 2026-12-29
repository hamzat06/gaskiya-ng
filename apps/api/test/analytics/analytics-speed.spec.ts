import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { addDays, lagosDateKey, lagosInstant, presetRange } from '@gaskiya/shared';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers } from '../helpers/firms.js';

/**
 * Speed check (run on demand: ANALYTICS_BENCH=1 pnpm --filter api exec vitest run
 * test/analytics/analytics-speed.spec.ts). One firm with 10,000 cases, ~60,000 hearings, 8,000
 * invoices and their payments, plus a second firm of the same size so firm_id filtering is real.
 * Times each endpoint 20 times over HTTP and prints the median and the slowest.
 */
const RUN = process.env.ANALYTICS_BENCH === '1';
const CASES = 10_000;
const INVOICES = 8_000;
const RUNS = 20;

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;

beforeAll(async () => {
  if (!RUN) return;
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  await resetDatabase();
}, 120_000);
afterAll(async () => {
  await app?.close();
});

/** Same numbers every run. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
}

const TYPES = [
  'CIVIL',
  'COMMERCIAL',
  'LAND_PROPERTY',
  'FAMILY',
  'EMPLOYMENT',
  'PROBATE',
  'CRIMINAL',
  'TAX',
] as const;

async function fill(firmId: string, members: string[], seed: number) {
  const r = rng(seed);
  const today = lagosDateKey();
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const daysAgo = (max: number) => Math.floor(r() * max);
  const courts = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      unscoped.court.create({
        data: {
          state: 'Lagos',
          courtType: 'HIGH_COURT',
          division: `Speed ${seed}-${i}-${Date.now()}`,
          name: `Court ${i}`,
        },
      }),
    ),
  );
  const clients = Array.from({ length: 1500 }, (_, i) => ({
    id: randomUUID(),
    firmId,
    type: 'CORPORATE' as const,
    name: `Client ${i}`,
    nameNorm: `client${i}`,
  }));
  await unscoped.client.createMany({ data: clients });

  const cases = Array.from({ length: CASES }, () => {
    const opened = daysAgo(430);
    const closed = r() < 0.4 ? Math.max(0, opened - 1 - daysAgo(opened || 1)) : null;
    return {
      id: randomUUID(),
      firmId,
      clientId: pick(clients).id,
      title: 'Speed case',
      caseType: pick(TYPES),
      status: closed !== null ? ('CLOSED' as const) : ('ACTIVE' as const),
      courtId: r() < 0.9 ? pick(courts).id : null,
      importId: r() < 0.03 ? randomUUID() : null,
      createdAt: lagosInstant(addDays(today, -opened), '10:00'),
      closedAt: closed !== null ? lagosInstant(addDays(today, -closed), '15:00') : null,
      closedAtEstimated: closed !== null && r() < 0.1,
    };
  });
  for (let i = 0; i < cases.length; i += 5000)
    await unscoped.case.createMany({ data: cases.slice(i, i + 5000) });
  await unscoped.caseAssignment.createMany({
    data: cases.flatMap((c) => {
      if (r() < 0.1) return [];
      const a = pick(members);
      const b = pick(members);
      return [...new Set([a, b])].map((membershipId) => ({ firmId, caseId: c.id, membershipId }));
    }),
  });

  const hearings = cases.flatMap((c) =>
    Array.from({ length: 1 + Math.floor(r() * 11) }, () => {
      const ago = daysAgo(430) - 60; // up to 60 days ahead
      const date = addDays(today, -ago);
      const past = ago > 0;
      const done = past && r() < 0.85;
      return {
        firmId,
        caseId: c.id,
        date: new Date(`${date}T00:00:00Z`),
        startsAt: lagosInstant(date, '09:00'),
        purpose: 'HEARING' as const,
        createdByName: 'Speed',
        outcome: done ? 'Heard' : null,
        outcomeRecordedAt: done ? new Date() : null,
        adjournmentReason: done && r() < 0.55 ? 'Adjourned' : null,
        cancelledAt: r() < 0.02 ? new Date() : null,
      };
    }),
  );
  for (let i = 0; i < hearings.length; i += 5000)
    await unscoped.hearing.createMany({ data: hearings.slice(i, i + 5000) });

  let seq = 0;
  const invoices = Array.from({ length: INVOICES }, () => {
    const issued = daysAgo(430);
    const total = (50_000 + Math.floor(r() * 2_000_000)) * 100;
    const vat = r() < 0.6 ? Math.round((total * 75) / 1075) : 0;
    const paid = r() < 0.5 ? total : r() < 0.5 ? Math.floor(total / 2) : 0;
    const status = paid === total ? 'PAID' : paid ? 'PART_PAID' : issued > 30 ? 'OVERDUE' : 'SENT';
    seq++;
    return {
      id: randomUUID(),
      firmId,
      clientId: pick(clients).id,
      status: status as 'PAID' | 'PART_PAID' | 'OVERDUE' | 'SENT',
      number: `S-${seed}-${seq}`,
      year: 2026,
      seq,
      issueDate: new Date(`${addDays(today, -issued)}T00:00:00Z`),
      dueDate: new Date(`${addDays(today, -issued + 30)}T00:00:00Z`),
      subtotalKobo: BigInt(total - vat),
      vatKobo: BigInt(vat),
      totalKobo: BigInt(total),
      amountPaidKobo: BigInt(paid),
      createdByName: 'Speed',
      sentAt: new Date(),
      issuedAgo: issued,
    };
  });
  await unscoped.invoice.createMany({ data: invoices.map(({ issuedAgo: _, ...i }) => i) });
  const payments = invoices.flatMap((i) => {
    const paid = Number(i.amountPaidKobo);
    if (!paid) return [];
    const wht = r() < 0.3 ? Math.floor(paid / 20) : 0;
    const on = addDays(today, -Math.max(0, i.issuedAgo - daysAgo(30)));
    const row = (amount: number, method: 'BANK_TRANSFER' | 'WITHHOLDING_TAX') => ({
      firmId,
      invoiceId: i.id,
      amountKobo: BigInt(amount),
      method,
      paidOn: new Date(`${on}T00:00:00Z`),
      recordedByName: 'Speed',
    });
    return wht
      ? [row(paid - wht, 'BANK_TRANSFER'), row(wht, 'WITHHOLDING_TAX')]
      : [row(paid, 'BANK_TRANSFER')];
  });
  for (let i = 0; i < payments.length; i += 5000)
    await unscoped.payment.createMany({ data: payments.slice(i, i + 5000) });
  return { hearings: hearings.length, payments: payments.length };
}

describe.skipIf(!RUN)('Analytics speed with 10,000 cases', () => {
  it('every section answers quickly', async () => {
    const a = await h.newFirm();
    const b = await h.newFirm();
    const members = async (f: typeof a) => [
      f.adminMembershipId,
      ...(await Promise.all(
        ['Lawyer One', 'Lawyer Two', 'Lawyer Three', 'Lawyer Four'].map(
          async (name) => (await h.join(f.admin, f.slug, 'LAWYER', name)).membershipId,
        ),
      )),
    ];
    const sizes = await fill(a.firm.id, await members(a), 7);
    await fill(b.firm.id, await members(b), 11);
    await unscoped.$executeRawUnsafe('ANALYZE');
    console.log(
      `Firm A: ${CASES} cases, ${sizes.hearings} hearings, ${INVOICES} invoices, ${sizes.payments} payments (firm B the same size)`,
    );

    const today = lagosDateKey();
    const out: string[] = [];
    for (const preset of ['LAST_12_MONTHS', 'THIS_MONTH'] as const) {
      const p = presetRange(preset, today);
      for (const path of ['cases', 'hearings', 'workload', 'money', 'export']) {
        const url =
          path === 'workload'
            ? '/analytics/workload'
            : `/analytics/${path}?from=${p.from}&to=${p.to}`;
        const call = () => (path === 'export' ? a.admin.download(url) : a.admin.get(url));
        for (let i = 0; i < 2; i++) expect((await call()).status).toBe(200); // warm up
        const times: number[] = [];
        for (let i = 0; i < RUNS; i++) {
          const t = performance.now();
          const res = await call();
          times.push(performance.now() - t);
          expect(res.status).toBe(200);
        }
        times.sort((x, y) => x - y);
        const median = (times[RUNS / 2 - 1]! + times[RUNS / 2]!) / 2;
        out.push(
          `${preset.padEnd(15)} ${path.padEnd(9)} median ${median.toFixed(0).padStart(4)} ms   slowest ${times[RUNS - 1]!.toFixed(0).padStart(4)} ms`,
        );
      }
    }
    console.log(`\n${out.join('\n')}\n`);

    // Query plans for the biggest reads (firm_id named explicitly: this is test-only raw SQL).
    const p = presetRange('LAST_12_MONTHS', today);
    const plans = {
      'hearings per day': `EXPLAIN ANALYZE SELECT date, count(*) FROM hearings h JOIN cases c ON c.id = h.case_id AND c.firm_id = h.firm_id WHERE h.firm_id = '${a.firm.id}' AND h.cancelled_at IS NULL AND c.deleted_at IS NULL AND h.date BETWEEN '${p.from}' AND '${p.to}' GROUP BY date`,
      'cases opened': `EXPLAIN ANALYZE SELECT created_at FROM cases WHERE firm_id = '${a.firm.id}' AND deleted_at IS NULL AND import_id IS NULL AND created_at >= '${p.from}'`,
      'invoices billed per day': `EXPLAIN ANALYZE SELECT issue_date, sum(total_kobo) FROM invoices WHERE firm_id = '${a.firm.id}' AND deleted_at IS NULL AND status NOT IN ('DRAFT','CANCELLED') AND issue_date BETWEEN '${p.from}' AND '${p.to}' GROUP BY issue_date`,
    };
    for (const [name, sql] of Object.entries(plans)) {
      const rows = await unscoped.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(sql);
      console.log(`--- ${name}\n${rows.map((r) => r['QUERY PLAN']).join('\n')}`);
    }
  }, 600_000);
});
