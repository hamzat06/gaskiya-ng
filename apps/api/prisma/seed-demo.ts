import 'dotenv/config';
import { addDays, cleanUp, lagosDateKey, lagosInstant } from '@gaskiya/shared';
import { PasswordsService } from '../src/auth/passwords.service.js';
import { KNOWN_TEST_PASSWORDS } from '../src/auth/test-passwords.js';
import { assertDevOrTest } from '../src/config/dev-only.js';
import { createBaseClient } from '../src/prisma/prisma.factory.js';

/**
 * `pnpm --filter api db:seed:demo`: a local demo firm with three people, clients, cases and
 * hearings, so the app can be tried without the browser scripts (decided 28 Dec 2026).
 * Development and test only: it refuses on staging and production. Run `db:seed` first (courts).
 * Safe to run twice: it does nothing when the demo firm is already there.
 */
const SLUG = 'demo-chambers';
const PASSWORD = KNOWN_TEST_PASSWORDS[0]!;
const PEOPLE = [
  { email: 'demo.admin@example.ng', fullName: 'Ngozi Okafor', role: 'ADMIN' },
  { email: 'demo.lawyer@example.ng', fullName: 'Emeka Bello', role: 'LAWYER' },
  { email: 'demo.staff@example.ng', fullName: 'Aisha Musa', role: 'STAFF' },
] as const;

async function main() {
  assertDevOrTest('the demo firm and its test accounts');
  const prisma = createBaseClient(process.env.DATABASE_URL!);
  try {
    if (await prisma.firm.findUnique({ where: { slug: SLUG } })) {
      console.log(`The demo firm is already there: http://${SLUG}.gaskiya.localhost:3000`);
      return;
    }
    const courts = await prisma.court.findMany({
      where: { state: 'Lagos', courtType: { in: ['HIGH_COURT', 'MAGISTRATE_COURT'] } },
      orderBy: { name: 'asc' },
      take: 2,
    });
    if (courts.length < 2) throw new Error('No courts yet: run `pnpm --filter api db:seed` first.');

    const passwordHash = await new PasswordsService().hash(PASSWORD);
    const today = lagosDateKey();

    await prisma.$transaction(async (tx) => {
      const users = [];
      for (const p of PEOPLE) {
        const existing = await tx.user.findUnique({ where: { email: p.email } });
        if (existing) throw new Error(`${p.email} already has an account; remove it first.`);
        users.push(
          await tx.user.create({
            data: {
              email: p.email,
              fullName: p.fullName,
              passwordHash,
              usesTestPassword: true,
              emailVerifiedAt: new Date(),
            },
          }),
        );
      }
      const [admin, lawyer] = users as [(typeof users)[0], (typeof users)[0], (typeof users)[0]];
      const firm = await tx.firm.create({
        data: {
          name: 'Demo Chambers',
          slug: SLUG,
          email: 'info@demo-chambers.example.ng',
          phone: '+2348031234567',
          city: 'Lagos',
          state: 'Lagos',
          signupType: 'FIRM',
          subscriptionStatus: 'TRIAL',
          trialEndsAt: new Date(Date.now() + 14 * 864e5),
          onboardingCompleted: true,
        },
      });
      const members = [];
      for (const [i, p] of PEOPLE.entries()) {
        members.push(
          await tx.membership.create({
            data: { userId: users[i]!.id, firmId: firm.id, role: p.role },
          }),
        );
      }
      const [adminM, lawyerM, staffM] = members as [
        (typeof members)[0],
        (typeof members)[0],
        (typeof members)[0],
      ];
      await tx.auditLog.create({
        data: {
          firmId: firm.id,
          userId: admin.id,
          userName: admin.fullName,
          action: 'firm.created',
          entity: 'firm',
          entityId: firm.id,
          changes: { type: 'FIRM', demo: true },
        },
      });

      const client = (name: string, type: 'INDIVIDUAL' | 'CORPORATE') =>
        tx.client.create({
          data: { firmId: firm.id, type, name, nameNorm: cleanUp(name), createdById: admin.id },
        });
      const adebayo = await client('Adebayo Holdings Ltd', 'CORPORATE');
      const chioma = await client('Chioma Eze', 'INDIVIDUAL');
      const yusuf = await client('Yusuf Danjuma', 'INDIVIDUAL');

      const cases = [
        {
          client: adebayo,
          title: 'Adebayo Holdings Ltd v First Coastal Bank Plc',
          suit: 'LD/1042/2026',
          type: 'COMMERCIAL' as const,
          court: courts[0]!,
          party: { name: 'First Coastal Bank Plc', role: 'DEFENDANT' as const },
          assigned: [lawyerM, staffM],
          hearing: { days: 2, time: '09:00', purpose: 'MENTION' as const },
        },
        {
          client: chioma,
          title: 'Eze v Eze',
          suit: 'LD/2219/2026',
          type: 'FAMILY' as const,
          court: courts[0]!,
          party: { name: 'Ikenna Eze', role: 'RESPONDENT' as const },
          assigned: [lawyerM],
          hearing: { days: 5, time: '10:30', purpose: 'HEARING' as const },
        },
        {
          client: yusuf,
          title: 'State v Danjuma',
          suit: 'MIK/377/2026',
          type: 'CRIMINAL' as const,
          court: courts[1]!,
          party: { name: 'The State', role: 'PROSECUTION' as const },
          assigned: [adminM],
          hearing: { days: 1, time: '09:30', purpose: 'TRIAL' as const },
        },
        {
          client: adebayo,
          title: 'Adebayo Holdings Ltd v Lekki Estates Ltd',
          suit: 'LD/0881/2026',
          type: 'LAND_PROPERTY' as const,
          court: courts[0]!,
          party: { name: 'Lekki Estates Ltd', role: 'DEFENDANT' as const },
          assigned: [adminM],
          hearing: { days: 9, time: '11:00', purpose: 'MOTION' as const },
        },
      ];
      for (const c of cases) {
        const kase = await tx.case.create({
          data: {
            firmId: firm.id,
            clientId: c.client.id,
            title: c.title,
            suitNumber: c.suit,
            suitNumberNorm: cleanUp(c.suit),
            caseType: c.type,
            courtId: c.court.id,
            createdById: admin.id,
          },
        });
        await tx.caseParty.create({
          data: {
            firmId: firm.id,
            caseId: kase.id,
            name: c.party.name,
            nameNorm: cleanUp(c.party.name),
            role: c.party.role,
          },
        });
        for (const m of c.assigned) {
          await tx.caseAssignment.create({
            data: { firmId: firm.id, caseId: kase.id, membershipId: m.id },
          });
        }
        const date = addDays(today, c.hearing.days);
        await tx.hearing.create({
          data: {
            firmId: firm.id,
            caseId: kase.id,
            date: new Date(`${date}T00:00:00Z`),
            time: c.hearing.time,
            startsAt: lagosInstant(date, c.hearing.time),
            purpose: c.hearing.purpose,
            createdById: admin.id,
            createdByName: admin.fullName,
          },
        });
        await tx.caseNote.create({
          data: {
            firmId: firm.id,
            caseId: kase.id,
            authorId: lawyer.id,
            authorName: lawyer.fullName,
            body: 'Demo note: file the reply before the next date.',
          },
        });
      }
    });

    console.log(`Demo firm created: http://${SLUG}.gaskiya.localhost:3000`);
    for (const p of PEOPLE) console.log(`  ${p.role.padEnd(6)} ${p.email}`);
    console.log('  Password: the shared test password (KNOWN_TEST_PASSWORDS[0]).');
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
