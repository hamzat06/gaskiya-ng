import { type CaseSummary, type PersonRef, personLabel } from '@gaskiya/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import { startOfLagosToday } from './case-access.js';

/** A person on a firm record, labelled "(former member)" / "(account closed)" when they've gone. */
export const personSelect = {
  id: true,
  status: true,
  user: { select: { fullName: true, status: true } },
} satisfies Prisma.MembershipSelect;

export function personRef(
  m: Prisma.MembershipGetPayload<{ select: typeof personSelect }>,
): PersonRef {
  return {
    membershipId: m.id,
    name: personLabel(m.user.fullName, {
      accountClosed: m.user.status === 'CLOSED',
      formerMember: m.status === 'DEACTIVATED',
    }),
  };
}

/** Fields for a case row in lists. `now` decides which hearing is "next". */
export function caseSummarySelect(now = new Date()) {
  return {
    id: true,
    title: true,
    suitNumber: true,
    caseType: true,
    status: true,
    updatedAt: true,
    client: { select: { id: true, name: true } },
    court: { select: { id: true, name: true } },
    assignments: {
      orderBy: { createdAt: 'asc' },
      select: { membership: { select: personSelect } },
    },
    hearings: {
      where: {
        startsAt: { gte: startOfLagosToday(now) },
        outcomeRecordedAt: null,
        cancelledAt: null,
      },
      orderBy: { startsAt: 'asc' },
      take: 1,
      select: { startsAt: true },
    },
  } satisfies Prisma.CaseSelect;
}

type SummaryRow = Prisma.CaseGetPayload<{ select: ReturnType<typeof caseSummarySelect> }>;

export function toCaseSummary(c: SummaryRow): CaseSummary {
  return {
    id: c.id,
    title: c.title,
    suitNumber: c.suitNumber,
    caseType: c.caseType,
    status: c.status,
    client: c.client,
    court: c.court,
    assignees: c.assignments.map((a) => personRef(a.membership)),
    nextHearingAt: c.hearings[0]?.startsAt.toISOString() ?? null,
    updatedAt: c.updatedAt.toISOString(),
  };
}
