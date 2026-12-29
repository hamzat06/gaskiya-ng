import 'dotenv/config';
import {
  addDays,
  CASE_LINK_DAYS,
  cleanUp,
  invoiceNumber,
  lagosDateKey,
  lagosInstant,
  MAX_FOUNDING_FIRMS,
} from '@gaskiya/shared';
import type { Prisma } from '../generated/prisma/client.js';
import { PasswordsService } from '../src/auth/passwords.service.js';
import { KNOWN_TEST_PASSWORDS } from '../src/auth/test-passwords.js';
import { linkUrl, newToken, tokenHash } from '../src/case-links/case-link-crypto.js';
import { assertDevOrTest } from '../src/config/dev-only.js';
import { seedHistory } from './seed-demo-history.js';
import { billToOf, issuerOf } from '../src/invoices/invoice-view.js';
import { createBaseClient } from '../src/prisma/prisma.factory.js';

/**
 * `pnpm --filter api db:seed:demo`: Demo Chambers, a realistic local firm so every screen has
 * something to show (decided 28 Dec 2026). Development and test only; refuses elsewhere. Run
 * `db:seed` first (courts).
 *
 * Re-runnable: an earlier Demo Chambers is retired first, the way closing a firm purges it (its
 * records deleted, the firm marked purged, the web address freed). The audit log is insert-only,
 * so the old history stays with the retired firm. The demo people are kept and reset.
 */
const SLUG = 'demo-chambers';
const PREFIX = 'DC';
const PASSWORD = KNOWN_TEST_PASSWORDS[0]!;
const DAY = 864e5;
/** Days since the firm joined: it has 14 months of history for Analytics. */
const FIRM_AGE = 432;

const PEOPLE = {
  admin: { email: 'demo.admin@example.ng', fullName: 'Ngozi Okafor', role: 'ADMIN' },
  lawyer: { email: 'demo.lawyer@example.ng', fullName: 'Emeka Bello', role: 'LAWYER' },
  abuja: { email: 'demo.abuja@example.ng', fullName: 'Tolu Adeyemi', role: 'LAWYER' },
  staff: { email: 'demo.staff@example.ng', fullName: 'Aisha Musa', role: 'STAFF' },
} as const;
type Who = keyof typeof PEOPLE;
const WHO = Object.keys(PEOPLE) as Who[];

type Db = ReturnType<typeof createBaseClient>;
type Person = { id: string | null; fullName: string };

// ───────────── dates (Lagos) ─────────────

const today = lagosDateKey();
/** Courts don't sit at weekends or on the fixed public holidays around the new year. */
const HOLIDAYS = ['12-25', '12-26', '01-01'];
const isWeekend = (key: string) =>
  [0, 6].includes(new Date(`${key}T12:00:00Z`).getUTCDay()) || HOLIDAYS.includes(key.slice(5));
/** The n-th court day from today: 0 is today (or the next weekday if today is a weekend). */
function workdayAhead(n: number): string {
  let key = today;
  while (isWeekend(key)) key = addDays(key, 1);
  for (let seen = 0; seen < n;) {
    key = addDays(key, 1);
    if (!isWeekend(key)) seen++;
  }
  return key;
}
/** The n-th court day before today (n ≥ 1). */
function workdayBack(n: number): string {
  let key = today;
  for (let seen = 0; seen < n;) {
    key = addDays(key, -1);
    if (!isWeekend(key)) seen++;
  }
  return key;
}
const dateCol = (key: string) => new Date(`${key}T00:00:00Z`);
const at = (key: string, hour: number) => lagosInstant(key, `${String(hour).padStart(2, '0')}:00`);
/** `days` calendar days ago, at `hour` Lagos time. */
const ago = (days: number, hour = 10) => at(addDays(today, -days), hour);

// ───────────── the firm's story ─────────────

const CLIENTS = [
  {
    key: 'adebayo',
    name: 'Adebayo Holdings Ltd',
    type: 'CORPORATE',
    email: 'legal@adebayoholdings.example.ng',
    agreed: true,
    phone: '+2348031110001',
  },
  {
    key: 'chioma',
    name: 'Chioma Eze',
    type: 'INDIVIDUAL',
    email: 'chioma.eze@example.ng',
    agreed: true,
    phone: '+2348031110002',
  },
  {
    key: 'yusuf',
    name: 'Yusuf Danjuma',
    type: 'INDIVIDUAL',
    email: null,
    agreed: false,
    phone: '+2348031110003',
  },
  {
    key: 'zenith',
    name: 'Zenith Crest Properties Ltd',
    type: 'CORPORATE',
    email: 'accounts@zenithcrest.example.ng',
    agreed: false,
    phone: null,
  },
  {
    key: 'ifeanyi',
    name: 'Ifeanyi Nwosu',
    type: 'INDIVIDUAL',
    email: null,
    agreed: false,
    phone: '+2348031110005',
  },
  {
    key: 'grain',
    name: 'Abuja Grain Traders Cooperative',
    type: 'CORPORATE',
    email: 'secretary@abujagrain.example.ng',
    agreed: false,
    phone: '+2349031110006',
  },
  {
    key: 'halima',
    name: 'Halima Bello',
    type: 'INDIVIDUAL',
    email: null,
    agreed: false,
    phone: '+2348031110007',
  },
  {
    key: 'seun',
    name: 'Oluwaseun Johnson',
    type: 'INDIVIDUAL',
    email: null,
    agreed: false,
    phone: '+2348031110008',
  },
] as const;
type ClientKey = (typeof CLIENTS)[number]['key'];

/** Court picks, matched against the seeded court list (division preferred, else any of the type). */
const COURT = {
  ikeja: { state: 'Lagos', courtType: 'HIGH_COURT', division: /Ikeja/i },
  lagosIsland: { state: 'Lagos', courtType: 'HIGH_COURT', division: /Lagos|Island/i },
  fhcLagos: { state: 'Lagos', courtType: 'FEDERAL_HIGH_COURT', division: /./ },
  magistrate: { state: 'Lagos', courtType: 'MAGISTRATE_COURT', division: /./ },
  fct: { state: 'FCT', courtType: 'HIGH_COURT', division: /./ },
  fhcAbuja: { state: 'FCT', courtType: 'FEDERAL_HIGH_COURT', division: /./ },
  appealAbuja: { state: 'FCT', courtType: 'COURT_OF_APPEAL', division: /Abuja/i },
} as const;
type CourtKey = keyof typeof COURT;

type Purpose =
  'MENTION' | 'HEARING' | 'TRIAL' | 'MOTION' | 'ADOPTION' | 'RULING' | 'JUDGMENT' | 'REPORT';
/**
 * past: an earlier hearing `ago` weekdays back, with its outcome (adjourned to `next` when it has
 * a reason). next: the coming hearing, `ahead` weekdays from today. missing: an earlier hearing
 * whose outcome nobody has recorded.
 */
interface CaseSeed {
  title: string;
  suit: string | null;
  type:
    | 'CIVIL'
    | 'CRIMINAL'
    | 'LAND_PROPERTY'
    | 'FAMILY'
    | 'PROBATE'
    | 'COMMERCIAL'
    | 'EMPLOYMENT'
    | 'FUNDAMENTAL_RIGHTS'
    | 'CORPORATE'
    | 'APPEAL';
  status: 'ACTIVE' | 'ADJOURNED' | 'PENDING' | 'CLOSED';
  client: ClientKey;
  court: CourtKey;
  party: {
    name: string;
    role: 'CLAIMANT' | 'DEFENDANT' | 'RESPONDENT' | 'APPELLANT' | 'PROSECUTION' | 'PETITIONER';
  };
  team: Who[];
  /** Days since it was added. */
  opened: number;
  past?: { ago: number; time: string; outcome: string; reason?: string };
  next?: { ahead: number; time: string; purpose: Purpose };
  missing?: { ago: number; time: string };
  clientUpdate?: string;
}

const CASES: CaseSeed[] = [
  {
    title: 'Adebayo Holdings Ltd v First Coastal Bank Plc',
    suit: 'LD/1042/2026',
    type: 'COMMERCIAL',
    status: 'ACTIVE',
    client: 'adebayo',
    court: 'lagosIsland',
    party: { name: 'First Coastal Bank Plc', role: 'DEFENDANT' },
    team: ['lawyer', 'staff'],
    opened: 28,
    past: {
      ago: 5,
      time: '09:00',
      outcome: 'Claimant’s witness cross-examined. Defence to open its case.',
      reason: 'Defence asked for time to call its witness',
    },
    next: { ahead: 1, time: '09:00', purpose: 'HEARING' },
    clientUpdate:
      'Your witness gave evidence and was cross-examined. The bank opens its case at the next date.',
  },
  {
    title: 'Adebayo Holdings Ltd v Lekki Estates Ltd',
    suit: 'LD/0881/2026',
    type: 'LAND_PROPERTY',
    status: 'ADJOURNED',
    client: 'adebayo',
    court: 'ikeja',
    party: { name: 'Lekki Estates Ltd', role: 'DEFENDANT' },
    team: ['admin'],
    opened: 27,
    past: {
      ago: 3,
      time: '10:00',
      outcome: 'Motion for interlocutory injunction argued.',
      reason: 'Court to rule on the motion',
    },
    next: { ahead: 6, time: '10:00', purpose: 'RULING' },
  },
  {
    title: 'Eze v Eze',
    suit: 'LD/2219/2026',
    type: 'FAMILY',
    status: 'ACTIVE',
    client: 'chioma',
    court: 'ikeja',
    party: { name: 'Ikenna Eze', role: 'RESPONDENT' },
    team: ['lawyer'],
    opened: 26,
    past: {
      ago: 8,
      time: '11:00',
      outcome: 'Petition mentioned. Respondent served out of time.',
      reason: 'Respondent to regularise his papers',
    },
    next: { ahead: 3, time: '11:30', purpose: 'MENTION' },
  },
  {
    title: 'In re Estate of Chief Okonkwo Eze (deceased)',
    suit: 'PRO/114/2026',
    type: 'PROBATE',
    status: 'PENDING',
    client: 'chioma',
    court: 'lagosIsland',
    party: { name: 'Probate Registrar, Lagos', role: 'RESPONDENT' },
    team: ['lawyer'],
    opened: 12,
  },
  {
    title: 'State v Danjuma',
    suit: 'MIK/377/2026',
    type: 'CRIMINAL',
    status: 'ACTIVE',
    client: 'yusuf',
    court: 'magistrate',
    party: { name: 'Commissioner of Police', role: 'PROSECUTION' },
    team: ['admin', 'lawyer'],
    opened: 25,
    past: {
      ago: 4,
      time: '09:30',
      outcome: 'Plea taken. Bail granted on terms.',
      reason: 'Prosecution to open its case',
    },
    next: { ahead: 0, time: '09:30', purpose: 'TRIAL' },
  },
  {
    title: 'Zenith Crest Properties Ltd v Lagos State Ministry of Lands',
    suit: 'FHC/L/CS/412/2026',
    type: 'LAND_PROPERTY',
    status: 'ACTIVE',
    client: 'zenith',
    court: 'fhcLagos',
    party: { name: 'Lagos State Ministry of Lands', role: 'DEFENDANT' },
    team: ['admin', 'staff'],
    opened: 24,
    missing: { ago: 1, time: '10:00' },
  },
  {
    title: 'Zenith Crest Properties Ltd v Okoro (recovery of premises)',
    suit: 'MIK/1290/2026',
    type: 'LAND_PROPERTY',
    status: 'ADJOURNED',
    client: 'zenith',
    court: 'magistrate',
    party: { name: 'Chukwudi Okoro', role: 'DEFENDANT' },
    team: ['lawyer'],
    opened: 23,
    past: {
      ago: 4,
      time: '09:00',
      outcome: 'Defendant absent; court ordered substituted service.',
      reason: 'Substituted service on the defendant',
    },
    next: { ahead: 7, time: '09:00', purpose: 'MENTION' },
  },
  {
    title: 'Nwosu v Access Point Microfinance Bank Ltd',
    suit: 'LD/3307/2026',
    type: 'EMPLOYMENT',
    status: 'ACTIVE',
    client: 'ifeanyi',
    court: 'lagosIsland',
    party: { name: 'Access Point Microfinance Bank Ltd', role: 'DEFENDANT' },
    team: ['lawyer'],
    opened: 22,
    next: { ahead: 2, time: '10:30', purpose: 'MENTION' },
  },
  {
    title: 'Nwosu v Inspector-General of Police',
    suit: 'FHC/L/CS/988/2026',
    type: 'FUNDAMENTAL_RIGHTS',
    status: 'CLOSED',
    client: 'ifeanyi',
    court: 'fhcLagos',
    party: { name: 'Inspector-General of Police', role: 'RESPONDENT' },
    team: ['lawyer'],
    opened: 30,
    past: {
      ago: 15,
      time: '10:00',
      outcome: 'Judgment for the applicant; ₦2,000,000 damages awarded.',
    },
  },
  {
    title: 'Abuja Grain Traders Cooperative v Federal Capital Development Authority',
    suit: 'FCT/HC/CV/1504/2026',
    type: 'CIVIL',
    status: 'ACTIVE',
    client: 'grain',
    court: 'fct',
    party: { name: 'Federal Capital Development Authority', role: 'DEFENDANT' },
    team: ['abuja'],
    opened: 21,
    past: {
      ago: 7,
      time: '10:00',
      outcome: 'Pre-trial conference concluded. Issues settled.',
      reason: 'Matter fixed for trial',
    },
    next: { ahead: 4, time: '10:00', purpose: 'TRIAL' },
  },
  {
    title: 'Abuja Grain Traders Cooperative v Sahel Logistics Ltd',
    suit: 'FCT/HC/CV/2210/2026',
    type: 'COMMERCIAL',
    status: 'ADJOURNED',
    client: 'grain',
    court: 'fct',
    party: { name: 'Sahel Logistics Ltd', role: 'DEFENDANT' },
    team: ['abuja'],
    opened: 20,
    past: {
      ago: 2,
      time: '11:00',
      outcome: 'Defence witness partly cross-examined.',
      reason: 'Time ran out; cross-examination continues',
    },
    next: { ahead: 8, time: '11:00', purpose: 'HEARING' },
  },
  {
    title: 'Registered Trustees of Abuja Grain Traders v Corporate Affairs Commission',
    suit: 'FHC/ABJ/CS/733/2026',
    type: 'CORPORATE',
    status: 'PENDING',
    client: 'grain',
    court: 'fhcAbuja',
    party: { name: 'Corporate Affairs Commission', role: 'RESPONDENT' },
    team: ['abuja'],
    opened: 9,
    next: { ahead: 9, time: '09:00', purpose: 'MENTION' },
  },
  {
    title: 'Bello v Bello (custody)',
    suit: 'FCT/HC/PET/88/2026',
    type: 'FAMILY',
    status: 'ACTIVE',
    client: 'halima',
    court: 'fct',
    party: { name: 'Abdullahi Bello', role: 'RESPONDENT' },
    team: ['abuja', 'staff'],
    opened: 19,
    past: {
      ago: 9,
      time: '12:00',
      outcome: 'Welfare report ordered from the social welfare office.',
      reason: 'Awaiting the welfare report',
    },
    next: { ahead: 5, time: '12:00', purpose: 'REPORT' },
  },
  {
    title: 'Johnson v Ultima Motors Ltd',
    suit: null,
    type: 'COMMERCIAL',
    status: 'PENDING',
    client: 'seun',
    court: 'ikeja',
    party: { name: 'Ultima Motors Ltd', role: 'DEFENDANT' },
    team: ['lawyer'],
    opened: 5,
  },
  {
    title: 'In re Estate of Babatunde Johnson (deceased)',
    suit: 'PRO/208/2026',
    type: 'PROBATE',
    status: 'CLOSED',
    client: 'seun',
    court: 'lagosIsland',
    party: { name: 'Adeola Johnson', role: 'RESPONDENT' },
    team: ['admin'],
    opened: 31,
    past: { ago: 18, time: '10:00', outcome: 'Letters of administration granted.' },
  },
  {
    title: 'Danjuma v Sterling Haulage Ltd',
    suit: 'LD/5120/2026',
    type: 'EMPLOYMENT',
    status: 'ACTIVE',
    client: 'yusuf',
    court: 'ikeja',
    party: { name: 'Sterling Haulage Ltd', role: 'DEFENDANT' },
    team: ['lawyer'],
    opened: 18,
    next: { ahead: 1, time: '11:00', purpose: 'MOTION' },
  },
  {
    title: 'Kano Textiles Ltd v Adebayo Holdings Ltd (appeal)',
    suit: 'CA/A/1123/2026',
    type: 'APPEAL',
    status: 'ADJOURNED',
    client: 'adebayo',
    court: 'appealAbuja',
    party: { name: 'Kano Textiles Ltd', role: 'APPELLANT' },
    team: ['abuja'],
    opened: 29,
    past: {
      ago: 10,
      time: '09:00',
      outcome: 'Briefs of argument adopted.',
      reason: 'Judgment reserved',
    },
    next: { ahead: 9, time: '09:00', purpose: 'JUDGMENT' },
  },
  {
    title: 'Eze v Coastal Realtors Ltd',
    suit: 'LD/3955/2026',
    type: 'LAND_PROPERTY',
    status: 'ACTIVE',
    client: 'chioma',
    court: 'ikeja',
    party: { name: 'Coastal Realtors Ltd', role: 'DEFENDANT' },
    team: ['lawyer'],
    opened: 15,
    next: { ahead: 3, time: '09:00', purpose: 'MENTION' },
  },
];

// ───────────── main ─────────────

async function main() {
  assertDevOrTest('the demo firm and its test accounts');
  const db = createBaseClient(process.env.DATABASE_URL!);
  try {
    const courts = await db.court.findMany();
    const court = (k: CourtKey) => {
      const w = COURT[k];
      const same = courts.filter((c) => c.state === w.state && c.courtType === w.courtType);
      const c = same.find((x) => w.division.test(x.division)) ?? same[0];
      if (!c)
        throw new Error(
          `No ${w.courtType} in ${w.state}: run \`pnpm --filter api db:seed\` first.`,
        );
      return c;
    };
    for (const k of Object.keys(COURT) as CourtKey[]) court(k);

    await retireOldDemo(db);
    const passwordHash = await new PasswordsService().hash(PASSWORD);
    const founding =
      (await db.firm.count({ where: { isFoundingMember: true } })) < MAX_FOUNDING_FIRMS;
    const linkToken = newToken();
    let history: Awaited<ReturnType<typeof seedHistory>> | undefined;

    await db.$transaction(
      async (tx) => {
        const users = {} as Record<Who, { id: string; fullName: string }>;
        for (const who of WHO) {
          const p = PEOPLE[who];
          const data = {
            fullName: p.fullName,
            passwordHash,
            usesTestPassword: true,
            emailVerifiedAt: ago(FIRM_AGE, 8),
          };
          users[who] = await tx.user.upsert({
            where: { email: p.email },
            update: { ...data, status: 'ACTIVE' },
            create: { email: p.email, ...data },
            select: { id: true, fullName: true },
          });
        }
        const admin = users.admin;

        const firm = await tx.firm.create({
          data: {
            name: 'Demo Chambers',
            slug: SLUG,
            email: 'info@demo-chambers.example.ng',
            phone: '+2348031234567',
            nbaNumber: 'SCN045123',
            address: '14 Adeola Odeku Street, Victoria Island',
            city: 'Lagos',
            state: 'Lagos',
            signupType: 'FIRM',
            isTest: true,
            subscriptionStatus: 'TRIAL',
            // From the moment it is seeded: a fresh reset always has the full 14-day trial left.
            trialEndsAt: new Date(Date.now() + 14 * DAY),
            onboardingCompleted: true,
            clientUpdates: true,
            invoicePrefix: PREFIX,
            bankName: 'Zenith Bank',
            bankAccountName: 'Demo Chambers',
            bankAccountNumber: '1012345678',
            taxId: '12345678-0001',
            isFoundingMember: founding,
            foundingMarkedAt: founding ? ago(20) : null,
            createdAt: ago(FIRM_AGE, 8),
          },
        });
        const audit = (
          when: Date,
          by: Person | null,
          action: string,
          entity: string,
          entityId: string | null,
          changes?: Prisma.InputJsonValue,
        ) =>
          tx.auditLog.create({
            data: {
              firmId: firm.id,
              userId: by?.id ?? null,
              userName: by?.fullName ?? 'Gaskiya',
              action,
              entity,
              entityId,
              changes,
              ip: by?.id ? '102.89.34.17' : null,
              createdAt: when,
            },
          });

        // People: the Admin signed up and invited the others; Staff has Billing access.
        await audit(ago(FIRM_AGE, 8), admin, 'firm.created', 'firm', firm.id, { type: 'FIRM' });
        const members = {} as Record<Who, { id: string }>;
        for (const [i, who] of WHO.entries()) {
          const joined = FIRM_AGE - 2 - i * 3;
          members[who] = await tx.membership.create({
            data: {
              userId: users[who].id,
              firmId: firm.id,
              role: PEOPLE[who].role,
              billingAccess: who === 'staff',
              createdAt: ago(joined, 15),
            },
          });
          if (who !== 'admin') {
            await audit(ago(joined, 9), admin, 'invite.created', 'invite', null, {
              role: PEOPLE[who].role,
            });
            await audit(
              ago(joined, 15),
              users[who],
              'invite.accepted',
              'membership',
              members[who].id,
              { role: PEOPLE[who].role },
            );
          }
        }
        await audit(ago(25), admin, 'member.billing_access_on', 'membership', members.staff.id);
        await audit(ago(24), admin, 'firm.client_updates_on', 'firm', firm.id);
        if (founding) await audit(ago(20), null, 'firm.founding_marked', 'firm', firm.id);

        // Clients.
        const clients = {} as Record<
          ClientKey,
          { id: string; name: string; email: string | null; address: string | null }
        >;
        for (const [i, c] of CLIENTS.entries()) {
          clients[c.key] = await tx.client.create({
            data: {
              firmId: firm.id,
              type: c.type,
              name: c.name,
              nameNorm: cleanUp(c.name),
              email: c.email,
              phone: c.phone,
              address:
                c.type === 'CORPORATE'
                  ? 'Plot 7, Adeyemo Alakija Street, Victoria Island, Lagos'
                  : null,
              updatesAgreed: c.agreed,
              updatesAgreedAt: c.agreed ? ago(30 - i, 12) : null,
              updatesAgreedById: c.agreed ? admin.id : null,
              updatesAgreedByName: c.agreed ? admin.fullName : null,
              createdById: admin.id,
              createdAt: ago(FIRM_AGE - 4 - i, 11),
            },
            select: { id: true, name: true, email: true, address: true },
          });
          await audit(
            ago(FIRM_AGE - 4 - i, 11),
            admin,
            'client.created',
            'client',
            clients[c.key].id,
          );
          if (c.agreed)
            await audit(
              ago(30 - i, 12),
              admin,
              'client.updates_agreed',
              'client',
              clients[c.key].id,
            );
        }

        // Cases, their hearings and notes.
        const caseIds: string[] = [];
        for (const s of CASES) {
          const lead = users[s.team.find((w) => w !== 'staff') ?? 'admin'];
          const kase = await tx.case.create({
            data: {
              firmId: firm.id,
              clientId: clients[s.client].id,
              title: s.title,
              suitNumber: s.suit,
              suitNumberNorm: s.suit ? cleanUp(s.suit) : null,
              caseType: s.type,
              status: s.status,
              courtId: court(s.court).id,
              createdById: lead.id,
              createdAt: ago(s.opened, 12),
            },
          });
          caseIds.push(kase.id);
          await audit(ago(s.opened, 12), lead, 'case.created', 'case', kase.id);
          await tx.caseParty.create({
            data: {
              firmId: firm.id,
              caseId: kase.id,
              name: s.party.name,
              nameNorm: cleanUp(s.party.name),
              role: s.party.role,
            },
          });
          for (const who of s.team)
            await tx.caseAssignment.create({
              data: { firmId: firm.id, caseId: kase.id, membershipId: members[who].id },
            });

          let nextId: string | null = null;
          if (s.next) {
            const date = workdayAhead(s.next.ahead);
            nextId = (
              await tx.hearing.create({
                data: {
                  firmId: firm.id,
                  caseId: kase.id,
                  date: dateCol(date),
                  time: s.next.time,
                  startsAt: lagosInstant(date, s.next.time),
                  purpose: s.next.purpose,
                  createdById: lead.id,
                  createdByName: lead.fullName,
                  createdAt: s.past ? at(workdayBack(s.past.ago), 16) : ago(s.opened, 12),
                },
              })
            ).id;
            if (!s.past)
              await audit(ago(s.opened, 12), lead, 'hearing.created', 'hearing', nextId, {
                caseId: kase.id,
              });
          }
          if (s.past) {
            const date = workdayBack(s.past.ago);
            const recordedAt = at(date, 16);
            const adjourned = !!s.past.reason;
            const h = await tx.hearing.create({
              data: {
                firmId: firm.id,
                caseId: kase.id,
                date: dateCol(date),
                time: s.past.time,
                startsAt: lagosInstant(date, s.past.time),
                purpose: s.status === 'CLOSED' ? 'JUDGMENT' : 'HEARING',
                outcome: s.past.outcome,
                adjournmentReason: s.past.reason ?? null,
                outcomeRecordedAt: recordedAt,
                recordedById: lead.id,
                recordedByName: lead.fullName,
                nextHearingId: adjourned ? nextId : null,
                clientUpdate: s.clientUpdate ?? null,
                clientUpdateByName: s.clientUpdate ? lead.fullName : null,
                createdById: lead.id,
                createdByName: lead.fullName,
                createdAt: ago(s.opened, 12),
              },
            });
            await audit(ago(s.opened, 12), lead, 'hearing.created', 'hearing', h.id, {
              caseId: kase.id,
            });
            await tx.caseNote.create({
              data: {
                firmId: firm.id,
                caseId: kase.id,
                authorId: null,
                authorName: lead.fullName,
                isSystem: true,
                hearingId: h.id,
                body: `Outcome: ${s.past.outcome}${adjourned ? ` Adjourned: ${s.past.reason}.` : ''}`,
                createdAt: recordedAt,
              },
            });
            await audit(recordedAt, lead, 'hearing.outcome_recorded', 'hearing', h.id, {
              caseId: kase.id,
              adjourned,
              clientUpdate: !!s.clientUpdate,
            });
          }
          if (s.missing) {
            const date = workdayBack(s.missing.ago);
            const h = await tx.hearing.create({
              data: {
                firmId: firm.id,
                caseId: kase.id,
                date: dateCol(date),
                time: s.missing.time,
                startsAt: lagosInstant(date, s.missing.time),
                purpose: 'MENTION',
                createdById: lead.id,
                createdByName: lead.fullName,
                createdAt: ago(s.opened, 12),
              },
            });
            await audit(ago(s.opened, 12), lead, 'hearing.created', 'hearing', h.id, {
              caseId: kase.id,
            });
          }
        }
        // A few ordinary notes.
        const notes = [
          'Client called: wants to explore settlement before the next date.',
          'Bundle of documents filed and served. Proof of service on file.',
          'Witness statement on oath to be re-sworn before the trial date.',
        ];
        for (const [i, body] of notes.entries()) {
          const when = ago(3 - i, 14);
          const note = await tx.caseNote.create({
            data: {
              firmId: firm.id,
              caseId: caseIds[i]!,
              authorId: users.lawyer.id,
              authorName: users.lawyer.fullName,
              body,
              createdAt: when,
            },
          });
          await audit(when, users.lawyer, 'note.created', 'note', note.id, { caseId: caseIds[i]! });
        }

        // Invoices: draft, sent, part-paid, paid, overdue, and one paid partly by withholding tax.
        const issuer = issuerOf(firm);
        // Invoice numbers restart each year; the history and the recent invoices share them.
        const seqs = new Map<number, number>();
        const nextSeq = (year: number) => {
          const n = (seqs.get(year) ?? 0) + 1;
          seqs.set(year, n);
          return n;
        };

        // The earlier 14 months (Analytics): cases, an import, hearings, invoices and payments.
        history = await seedHistory(tx, {
          firmId: firm.id,
          today,
          users,
          members,
          courts: Object.fromEntries(
            (Object.keys(COURT) as CourtKey[]).map((k) => [k, court(k).id]),
          ),
          clients: CLIENTS.map((c) => ({ ...clients[c.key], corporate: c.type === 'CORPORATE' })),
          issuer,
          billToOf,
          nextSeq,
          prefix: PREFIX,
        });
        const invoice = async (p: {
          client: ClientKey;
          caseIndex: number;
          status: 'DRAFT' | 'SENT' | 'PART_PAID' | 'PAID' | 'OVERDUE';
          issued: number;
          dueIn: number;
          vat: boolean;
          items: [string, number][];
          payments?: {
            kobo: bigint | 'rest';
            method: 'CASH' | 'BANK_TRANSFER' | 'WITHHOLDING_TAX';
            ago: number;
            reference?: string;
          }[];
          reminders?: number;
        }) => {
          const subtotal = p.items.reduce((a, [, naira]) => a + BigInt(naira) * 100n, 0n);
          const vat = p.vat ? (subtotal * 750n) / 10_000n : 0n;
          const total = subtotal + vat;
          const issueKey = addDays(today, -p.issued);
          const year = Number(issueKey.slice(0, 4));
          const sent = p.status !== 'DRAFT';
          const seq = sent ? nextSeq(year) : null;
          let paid = 0n;
          const payments = (p.payments ?? []).map((x) => {
            const kobo = x.kobo === 'rest' ? total - paid : x.kobo;
            paid += kobo;
            return { ...x, kobo };
          });
          const c = clients[p.client];
          const created = ago(p.issued + 1, 14);
          const sentAt = ago(p.issued, 15);
          const inv = await tx.invoice.create({
            data: {
              firmId: firm.id,
              clientId: c.id,
              caseId: caseIds[p.caseIndex]!,
              caseTitle: CASES[p.caseIndex]!.title,
              number: seq ? invoiceNumber(PREFIX, year, seq) : null,
              year: seq ? year : null,
              seq,
              status: p.status,
              issueDate: dateCol(issueKey),
              dueDate: dateCol(addDays(issueKey, p.dueIn)),
              vatRateBp: p.vat ? 750 : 0,
              subtotalKobo: subtotal,
              vatKobo: vat,
              totalKobo: total,
              amountPaidKobo: paid,
              note: 'Thank you for your instructions.',
              issuer: sent ? issuer : undefined,
              billTo: sent ? billToOf(c) : undefined,
              sentAt: sent ? sentAt : null,
              sentById: sent ? admin.id : null,
              sentByName: sent ? admin.fullName : null,
              emailedAt: sent && c.email ? sentAt : null,
              remindersSent: p.reminders ?? 0,
              lastReminderAt: p.reminders ? ago(2, 8) : null,
              createdById: admin.id,
              createdByName: admin.fullName,
              createdAt: created,
            },
          });
          await tx.invoiceItem.createMany({
            data: p.items.map(([description, naira], position) => ({
              firmId: firm.id,
              invoiceId: inv.id,
              description,
              unitPriceKobo: BigInt(naira) * 100n,
              amountKobo: BigInt(naira) * 100n,
              position,
            })),
          });
          await audit(created, admin, 'invoice.created', 'invoice', inv.id);
          if (sent)
            await audit(sentAt, admin, 'invoice.sent', 'invoice', inv.id, { number: inv.number });
          for (const x of payments) {
            const when = ago(x.ago, 13);
            await tx.payment.create({
              data: {
                firmId: firm.id,
                invoiceId: inv.id,
                amountKobo: x.kobo,
                method: x.method,
                paidOn: dateCol(addDays(today, -x.ago)),
                reference: x.reference ?? null,
                recordedById: users.staff.id,
                recordedByName: users.staff.fullName,
                createdAt: when,
              },
            });
            await audit(when, users.staff, 'invoice.payment_recorded', 'invoice', inv.id, {
              method: x.method,
            });
          }
        };
        await invoice({
          client: 'yusuf',
          caseIndex: 4,
          status: 'PAID',
          issued: 25,
          dueIn: 14,
          vat: false,
          items: [['Professional fees: bail application', 250_000]],
          payments: [{ kobo: 'rest', method: 'CASH', ago: 21 }],
        });
        await invoice({
          client: 'ifeanyi',
          caseIndex: 7,
          status: 'OVERDUE',
          issued: 24,
          dueIn: 14,
          vat: false,
          items: [['Professional fees: pre-action letter and complaint', 180_000]],
          reminders: 1,
        });
        await invoice({
          client: 'zenith',
          caseIndex: 5,
          status: 'PART_PAID',
          issued: 20,
          dueIn: 30,
          vat: true,
          items: [
            ['Professional fees: Federal High Court suit', 1_200_000],
            ['Search report and certified true copies', 80_000],
          ],
          payments: [
            { kobo: 60_000_000n, method: 'BANK_TRANSFER', ago: 12, reference: 'ZEN/TRF/88213' },
          ],
        });
        await invoice({
          client: 'grain',
          caseIndex: 9,
          status: 'PAID',
          issued: 18,
          dueIn: 30,
          vat: true,
          items: [['Professional fees: FCT High Court suit', 800_000]],
          payments: [
            {
              kobo: 4_000_000n,
              method: 'WITHHOLDING_TAX',
              ago: 8,
              reference: 'WHT/FIRS/2026/0042',
            },
            { kobo: 'rest', method: 'BANK_TRANSFER', ago: 8, reference: 'AGT/TRF/5521' },
          ],
        });
        await invoice({
          client: 'chioma',
          caseIndex: 2,
          status: 'SENT',
          issued: 5,
          dueIn: 21,
          vat: false,
          items: [['Professional fees: petition and mentions', 300_000]],
        });
        await invoice({
          client: 'adebayo',
          caseIndex: 0,
          status: 'DRAFT',
          issued: 0,
          dueIn: 14,
          vat: true,
          items: [
            ['Professional fees: trial appearances (December)', 450_000],
            ['Filing and service', 35_000],
          ],
        });

        // One client link, on the first case (its client agreed to updates and has an email).
        await tx.caseLink.create({
          data: {
            firmId: firm.id,
            caseId: caseIds[0]!,
            tokenHash: tokenHash(linkToken),
            clientTitle: 'Your claim against First Coastal Bank',
            expiresAt: new Date(Date.now() + (CASE_LINK_DAYS - 3) * DAY),
            viewCount: 2,
            lastViewedAt: ago(1, 19),
            createdById: users.lawyer.id,
            createdByName: users.lawyer.fullName,
            createdAt: ago(3, 11),
          },
        });
        await audit(ago(3, 11), users.lawyer, 'case.link_turned_on', 'case', caseIds[0]!);
        for (const d of [2, 1])
          await audit(
            ago(d, 19),
            { id: null, fullName: 'Client (case link)' },
            'case.link_viewed',
            'case',
            caseIds[0]!,
            { caseId: caseIds[0]! },
          );

        // Recent sign-ins.
        const signIns: [number, Who][] = [
          [6, 'admin'],
          [5, 'abuja'],
          [4, 'lawyer'],
          [3, 'abuja'],
          [2, 'staff'],
          [1, 'admin'],
          [0, 'lawyer'],
        ];
        for (const [d, who] of signIns)
          await audit(ago(d, 8), users[who], 'firm.signed_in', 'firm', firm.id);
      },
      { timeout: 60_000 },
    );

    console.log(`Demo Chambers is ready: http://${SLUG}.gaskiya.localhost:3000`);
    for (const p of Object.values(PEOPLE)) console.log(`  ${p.role.padEnd(6)} ${p.email}`);
    console.log('  Password: the shared test password (KNOWN_TEST_PASSWORDS[0]).');
    console.log(
      `  ${CLIENTS.length} clients, ${CASES.length} cases, 6 invoices${founding ? ', founding firm' : ' (founding not set: 10 firms already have it)'}.`,
    );
    if (history)
      console.log(
        `  Earlier 14 months: ${history.clients} more clients, ${history.cases} cases (12 imported), ${history.hearings} hearings, ${history.invoices} invoices, ${history.payments} payments.`,
      );
    console.log(`  Client link (first case): ${linkUrl(linkToken)}`);
  } finally {
    await db.$disconnect();
  }
}

/** Frees the address the way closing a firm purges it; the audit history stays (insert-only). */
async function retireOldDemo(db: Db) {
  const old = await db.firm.findUnique({ where: { slug: SLUG }, select: { id: true } });
  if (!old) return;
  const firmId = old.id;
  await db.$transaction(
    async (tx) => {
      await tx.payment.deleteMany({ where: { firmId } });
      await tx.invoice.deleteMany({ where: { firmId } });
      await tx.document.deleteMany({ where: { firmId } });
      await tx.case.deleteMany({ where: { firmId } });
      await tx.client.deleteMany({ where: { firmId } });
      await tx.judge.deleteMany({ where: { addedByFirmId: firmId } });
      await tx.invite.deleteMany({ where: { firmId } });
      await tx.notificationPreference.deleteMany({ where: { firmId } });
      await tx.notificationLog.deleteMany({ where: { firmId } });
      await tx.pushSubscription.deleteMany({ where: { firmId } });
      await tx.sessionFirm.deleteMany({ where: { firmId } });
      await tx.membership.deleteMany({ where: { firmId } });
      await tx.firm.update({
        where: { id: firmId },
        data: {
          name: 'Closed firm',
          slug: `closed-${firmId}`,
          isFoundingMember: false,
          closedAt: new Date(),
          purgedAt: new Date(),
        },
      });
      await tx.auditLog.create({
        data: {
          firmId,
          userName: 'Demo seed',
          action: 'firm.purged',
          entity: 'firm',
          entityId: firmId,
        },
      });
    },
    { timeout: 60_000 },
  );
  console.log('Retired the earlier Demo Chambers (its audit history stays: insert-only).');
}

void main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
