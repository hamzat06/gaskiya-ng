import type { Prisma } from '../../generated/prisma/client.js';
import type { CurrentMember } from '../common/context/current-member.js';

/**
 * Case access (CLAUDE.md "Case access"): Admins see every case in the firm; Lawyers and Staff see
 * only cases they are assigned to. Every case, hearing, note, document and search query must
 * combine its own filter with this one. Trashed cases are excluded here too.
 *
 * Firm isolation is separate: the scoped Prisma client already adds firm_id.
 */
export function visibleCases(me: CurrentMember): Prisma.CaseWhereInput {
  return me.isAdmin
    ? { deletedAt: null }
    : { deletedAt: null, assignments: { some: { membershipId: me.membershipId } } };
}

/** Start of today in Lagos (UTC+1, no daylight saving), as a UTC instant. */
export function startOfLagosToday(now = new Date()): Date {
  const lagos = new Date(now.getTime() + 3600_000);
  return new Date(
    Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate()) - 3600_000,
  );
}
