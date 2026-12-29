import { addDays, cleanUp, invoiceNumber, lagosInstant } from '@gaskiya/shared';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * Demo Chambers' earlier 14 months (decided 2 Jan 2027, for Analytics): about a hundred cases
 * opened in Gaskiya, some closed; one Excel import; their hearings (outcomes, adjournments and a
 * couple still missing); and invoices with payments, withholding tax and balances of every age.
 * Deterministic: the same figures on every run, relative to today. Development and test only (the
 * caller checks).
 */

type Tx = Prisma.TransactionClient;
type Person = { id: string; fullName: string };
type LawyerKey = 'admin' | 'lawyer' | 'abuja';

export interface HistoryContext {
  firmId: string;
  today: string;
  users: Record<LawyerKey | 'staff', Person>;
  members: Record<LawyerKey | 'staff', { id: string }>;
  /** Court ids by the demo's court keys. */
  courts: Record<string, string>;
  /** The demo's own clients (history cases use them as well as their own). */
  clients: {
    id: string;
    name: string;
    email: string | null;
    address: string | null;
    corporate: boolean;
  }[];
  issuer: Prisma.InputJsonValue;
  billToOf: (c: {
    name: string;
    email: string | null;
    address: string | null;
  }) => Prisma.InputJsonValue;
  /** The next invoice number in a year, shared with the demo's recent invoices. */
  nextSeq: (year: number) => number;
  prefix: string;
}

const DAYS = 425; // about 14 months
const OLDEST_INVOICE = 26; // the demo's recent invoices are newer than this

/** mulberry32: small, fast and the same on every run. */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HISTORY_CLIENTS = [
  ['Harbour Point Estates Ltd', true],
  ['Okonkwo Family Trust', true],
  ['Lekki Gardens Residents Association', true],
  ['Kano Agro Exports Ltd', true],
  ['Ibrahim and Sons Ltd', true],
  ['Ogun Cement Works Ltd', true],
  ['Mrs Folake Adeyemi', false],
  ['Mr Emeka Nwosu', false],
  ['Delta Marine Services Ltd', true],
  ['Dr Bisi Akande', false],
] as const;

const OPPONENTS = [
  'Union Coastal Bank Plc',
  'Lagos State Property Development Corporation',
  'Sterling Homes Ltd',
  'Mr Tunde Lawal',
  'Mainland Logistics Ltd',
  'Federal Inland Revenue Service',
  'Mrs Kemi Odu',
  'Royal Crest Hotels Ltd',
  'Bright Future Schools Ltd',
  'Mr Sani Garba',
  'Nigerian Ports Authority',
  'Eko Builders Ltd',
  'Alhaji Musa Danladi',
  'Prime Insurance Plc',
];

/** [case type, weight] */
const TYPES = [
  ['COMMERCIAL', 26],
  ['LAND_PROPERTY', 22],
  ['CIVIL', 16],
  ['EMPLOYMENT', 10],
  ['FAMILY', 8],
  ['PROBATE', 6],
  ['CRIMINAL', 6],
  ['FUNDAMENTAL_RIGHTS', 3],
  ['APPEAL', 3],
] as const;
const COURTS = [
  ['ikeja', 30],
  ['lagosIsland', 24],
  ['fhcLagos', 14],
  ['magistrate', 9],
  ['fct', 12],
  ['fhcAbuja', 7],
  ['appealAbuja', 4],
] as const;
const PURPOSES = ['MENTION', 'HEARING', 'HEARING', 'TRIAL', 'MOTION', 'ADOPTION'] as const;
const OUTCOMES = [
  'Matter heard in part.',
  'Witness examined and cross-examined.',
  'Parties reported progress on settlement.',
  'Motion argued.',
  'Pleadings regularised.',
  'Final written addresses filed.',
];
const REASONS = [
  'Court did not sit',
  'Defence asked for time',
  'Witness unavailable',
  'Court to rule on the motion',
  'Parties exploring settlement',
  'Hearing notice not served',
];
const FEES = [
  'Professional fees: filing and first appearances',
  'Professional fees: trial appearances',
  'Professional fees: motion and ruling',
  'Professional fees: legal opinion and pre-action letter',
  'Professional fees: written addresses',
];

export async function seedHistory(tx: Tx, ctx: HistoryContext) {
  const r = rng(20270102);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const weighted = <T extends string>(xs: readonly (readonly [T, number])[]) => {
    const total = xs.reduce((s, [, w]) => s + w, 0);
    let n = r() * total;
    for (const [v, w] of xs) if ((n -= w) < 0) return v;
    return xs[0]![0];
  };
  const between = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const { firmId, today, users } = ctx;
  const key = (daysAgo: number) => addDays(today, -daysAgo);
  const at = (daysAgo: number, time: string) => lagosInstant(key(daysAgo), time);
  const dateCol = (k: string) => new Date(`${k}T00:00:00Z`);
  const weekday = (k: string) => new Date(`${k}T12:00:00Z`).getUTCDay();
  /** Back to the Friday before a weekend (dates in the past), or on to Monday (dates ahead). */
  const courtDay = (daysAgo: number) => {
    let d = daysAgo;
    while ([0, 6].includes(weekday(key(d)))) d += daysAgo > 0 ? 1 : -1;
    return d;
  };

  // Clients of the earlier months, added before their first case.
  const clients = [...ctx.clients];
  for (const [i, [name, corporate]] of HISTORY_CLIENTS.entries()) {
    const c = await tx.client.create({
      data: {
        firmId,
        type: corporate ? 'CORPORATE' : 'INDIVIDUAL',
        name,
        nameNorm: cleanUp(name),
        address: corporate ? '22 Awolowo Road, Ikoyi, Lagos' : null,
        createdById: users.admin.id,
        createdAt: at(DAYS + 2 - i * 3, '11:00'),
      },
      select: { id: true, name: true, email: true, address: true },
    });
    clients.push({ ...c, corporate });
  }

  // The Excel import: earlier matters brought in on one day (not "new" in Analytics).
  const importDay = 240;
  const imp = await tx.dataImport.create({
    data: {
      firmId,
      status: 'DONE',
      fileName: 'Matters before Gaskiya.xlsx',
      progress: 100,
      counts: {
        clients: { rows: 0, new: 0, existing: 0, choices: 0, problems: 0 },
        cases: { rows: 12, new: 12, existing: 0, choices: 0, problems: 0 },
        parties: { rows: 12, new: 12, existing: 0, choices: 0, problems: 0 },
        hearings: 0,
        saved: { clients: 0, cases: 12, parties: 12, hearings: 0, judges: 0 },
      },
      createdById: users.admin.id,
      createdByName: users.admin.fullName,
      membershipId: ctx.members.admin.id,
      confirmedAt: at(importDay, '10:30'),
      confirmedById: users.admin.id,
      confirmedByName: users.admin.fullName,
      finishedAt: at(importDay, '10:31'),
      expiresAt: at(importDay - 7, '10:00'),
      createdAt: at(importDay, '10:00'),
    },
  });

  let suit = 6100; // clear of the demo's own suit numbers
  let hearings = 0;
  let missingLeft = 2;
  const invoices: {
    caseId: string;
    caseTitle: string;
    client: (typeof clients)[number];
    issued: number;
  }[] = [];
  const plan = [
    ...Array.from({ length: 96 }, () => ({ imported: false })),
    ...Array.from({ length: 12 }, () => ({ imported: true })),
  ];
  let estimatedLeft = 4;
  let cases = 0;
  for (const p of plan) {
    // More matters in recent months, as the firm grows.
    const opened = p.imported ? importDay : Math.round(35 + (DAYS - 35) * Math.pow(r(), 1.1));
    const client = pick(clients);
    const opponent = pick(OPPONENTS);
    const type = weighted(TYPES);
    const title = `${client.name} v ${opponent}`;
    const closes = opened > 75 && r() < (p.imported ? 0.6 : 0.48);
    const closedAgo = closes ? between(3, opened - 40) : null;
    const estimated =
      closes && (p.imported || (estimatedLeft > 0 && closedAgo! > 150 && r() < 0.3));
    if (estimated && !p.imported) estimatedLeft--;
    const lead = weighted<LawyerKey>([
      ['lawyer', 40],
      ['admin', 30],
      ['abuja', 30],
    ]);
    const unassigned = r() < 0.06;
    const team: (LawyerKey | 'staff')[] = unassigned
      ? []
      : [lead, ...(r() < 0.25 ? ['staff' as const] : [])];
    const number = suit++;
    const year = Number(key(opened).slice(0, 4));
    const suitNumber = `${type === 'APPEAL' ? 'CA/L' : 'LD'}/${number}/${year}`;
    const kase = await tx.case.create({
      data: {
        firmId,
        clientId: client.id,
        title,
        suitNumber,
        suitNumberNorm: cleanUp(suitNumber),
        caseType: type,
        status: closes
          ? 'CLOSED'
          : weighted<'ACTIVE' | 'ADJOURNED' | 'PENDING'>([
              ['ACTIVE', 6],
              ['ADJOURNED', 3],
              ['PENDING', 1],
            ]),
        courtId: ctx.courts[weighted(COURTS)]!,
        importId: p.imported ? imp.id : null,
        createdById: users[lead].id,
        createdAt: at(opened, p.imported ? '10:31' : '12:00'),
        closedAt: closedAgo !== null ? at(closedAgo, '15:00') : null,
        closedAtEstimated: estimated,
      },
    });
    cases++;
    await tx.caseParty.create({
      data: {
        firmId,
        caseId: kase.id,
        name: opponent,
        nameNorm: cleanUp(opponent),
        role: 'DEFENDANT',
      },
    });
    for (const who of team)
      await tx.caseAssignment.create({
        data: { firmId, caseId: kase.id, membershipId: ctx.members[who].id },
      });

    // Hearings every three to seven weeks until it closed (judgment) or today.
    const by = users[lead];
    const end = closedAgo ?? 0;
    const rows: Prisma.HearingCreateManyInput[] = [];
    for (let d = opened - between(10, 30); d > end; d -= between(18, 42)) {
      const day = courtDay(d);
      if (day <= end) break;
      const last = closedAgo !== null && day - between(18, 42) <= end;
      const recorded = day > 0 && !(missingLeft > 0 && day < 30 && !closes && r() < 0.1);
      if (!recorded) missingLeft--;
      const adjourned = recorded && !last && r() < 0.55;
      const time = pick(['09:00', '09:30', '10:00', '11:00']);
      rows.push({
        firmId,
        caseId: kase.id,
        date: dateCol(key(day)),
        time,
        startsAt: lagosInstant(key(day), time),
        purpose: last ? 'JUDGMENT' : pick(PURPOSES),
        outcome: recorded ? (last ? 'Judgment delivered.' : pick(OUTCOMES)) : null,
        adjournmentReason: adjourned ? pick(REASONS) : null,
        outcomeRecordedAt: recorded ? at(day, '16:00') : null,
        recordedById: recorded ? by.id : null,
        recordedByName: recorded ? by.fullName : null,
        createdById: by.id,
        createdByName: by.fullName,
        createdAt: at(Math.min(opened, day + 30), '12:00'),
      });
      if (last) break;
    }
    // Open cases: the next date, in the coming six weeks for most.
    if (closedAgo === null && !p.imported && r() < 0.85) {
      const day = courtDay(-between(1, 42));
      const time = pick(['09:00', '10:00']);
      rows.push({
        firmId,
        caseId: kase.id,
        date: dateCol(key(day)),
        time,
        startsAt: lagosInstant(key(day), time),
        purpose: pick(PURPOSES),
        createdById: by.id,
        createdByName: by.fullName,
        createdAt: at(Math.max(1, Math.min(opened, 40)), '12:00'),
      });
    }
    if (rows.length) await tx.hearing.createMany({ data: rows });
    hearings += rows.length;

    // Invoices: fees on instruction, and later fees on longer matters.
    if (!p.imported) {
      const first = opened - between(2, 20);
      if (first >= OLDEST_INVOICE)
        invoices.push({ caseId: kase.id, caseTitle: title, client, issued: first });
      const later = opened - between(90, 200);
      if (later >= OLDEST_INVOICE && (closedAgo === null || later > closedAgo))
        invoices.push({ caseId: kase.id, caseTitle: title, client, issued: later });
    }
  }

  // Oldest first, so numbers run in date order within each year.
  invoices.sort((a, b) => b.issued - a.issued);
  let payments = 0;
  let cancelled = 0;
  for (const inv of invoices) {
    const fees = between(30, 700) * 5_000; // ₦150,000 – ₦3.5m
    const subtotal = BigInt(fees) * 100n;
    const vatOn = r() < (inv.client.corporate ? 0.75 : 0.3);
    const vat = vatOn ? (subtotal * 750n) / 10_000n : 0n;
    const total = subtotal + vat;
    const issueKey = key(inv.issued);
    const dueIn = r() < 0.5 ? 14 : 30;
    const year = Number(issueKey.slice(0, 4));
    const seq = ctx.nextSeq(year);
    const toCancel = cancelled < 2 && inv.issued > 100 && r() < 0.04;
    if (toCancel) cancelled++;

    // Older invoices are more likely paid by now.
    const age = inv.issued;
    const roll = r();
    const [paidShare, partShare] =
      age > 120 ? [0.82, 0.08] : age > 60 ? [0.65, 0.15] : [0.45, 0.15];
    const outcome = toCancel
      ? 'none'
      : roll < paidShare
        ? 'paid'
        : roll < paidShare + partShare
          ? 'part'
          : 'none';
    const wht =
      inv.client.corporate && outcome !== 'none' && r() < 0.45 ? (subtotal * 5n) / 100n : 0n;
    const paidOnAgo = Math.max(1, inv.issued - between(7, 55));
    const cash =
      outcome === 'paid'
        ? total - wht
        : outcome === 'part'
          ? (total * BigInt(between(35, 60))) / 100n - wht
          : 0n;
    const paid = cash + wht;
    const due = addDays(issueKey, dueIn);
    const status = toCancel
      ? 'CANCELLED'
      : paid === total
        ? 'PAID'
        : paid > 0n
          ? 'PART_PAID'
          : due < today
            ? 'OVERDUE'
            : 'SENT';
    const c = inv.client;
    const sentAt = at(inv.issued, '15:00');
    const created = await tx.invoice.create({
      data: {
        firmId,
        clientId: c.id,
        caseId: inv.caseId,
        caseTitle: inv.caseTitle,
        number: invoiceNumber(ctx.prefix, year, seq),
        year,
        seq,
        status,
        issueDate: dateCol(issueKey),
        dueDate: dateCol(due),
        vatRateBp: vatOn ? 750 : 0,
        subtotalKobo: subtotal,
        vatKobo: vat,
        totalKobo: total,
        amountPaidKobo: paid,
        note: 'Thank you for your instructions.',
        issuer: ctx.issuer,
        billTo: ctx.billToOf(c),
        sentAt,
        sentById: users.admin.id,
        sentByName: users.admin.fullName,
        createdById: users.admin.id,
        createdByName: users.admin.fullName,
        createdAt: at(inv.issued + 1, '14:00'),
        cancelledAt: toCancel ? at(inv.issued - 3, '10:00') : null,
        cancelledByName: toCancel ? users.admin.fullName : null,
        cancelReason: toCancel ? 'Raised in error; replaced' : null,
      },
    });
    await tx.invoiceItem.create({
      data: {
        firmId,
        invoiceId: created.id,
        description: pick(FEES),
        unitPriceKobo: subtotal,
        amountKobo: subtotal,
        position: 0,
      },
    });
    const pay = (amount: bigint, method: 'BANK_TRANSFER' | 'WITHHOLDING_TAX', reference: string) =>
      tx.payment.create({
        data: {
          firmId,
          invoiceId: created.id,
          amountKobo: amount,
          method,
          paidOn: dateCol(key(paidOnAgo)),
          reference,
          recordedById: users.staff.id,
          recordedByName: users.staff.fullName,
          createdAt: at(paidOnAgo, '13:00'),
        },
      });
    if (cash > 0n) {
      await pay(cash, 'BANK_TRANSFER', `TRF/${seq}`);
      payments++;
    }
    if (wht > 0n) {
      await pay(wht, 'WITHHOLDING_TAX', `WHT/${year}/${seq}`);
      payments++;
    }
  }

  return { clients: HISTORY_CLIENTS.length, cases, hearings, invoices: invoices.length, payments };
}
