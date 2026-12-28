import type { InvoiceAccess } from '@gaskiya/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { CurrentMember } from '../common/context/current-member.js';
import { AppError } from '../common/http/app-error.js';

/**
 * Who sees invoices (decided 28 Dec 2026):
 * - Admins: every invoice in the firm.
 * - Lawyers: invoices on cases they're assigned to, plus invoices with no case that they created.
 * - Staff with Billing access (given per person by an Admin): every sent invoice in the firm.
 * - Other Staff: none, unless an Admin turns on "Staff can view invoices and record payments";
 *   then sent invoices on cases they're assigned to.
 * Staff record payments; they never create, send or cancel. "Sent" = any invoice that has been
 * sent (part-paid, paid, overdue, cancelled too), never drafts.
 * Firm isolation is separate: the scoped Prisma client adds firm_id.
 */
export function invoiceAccess(
  me: Pick<CurrentMember, 'role'>,
  firm: { staffInvoices: boolean },
  member: { billingAccess: boolean },
): InvoiceAccess {
  if (me.role !== 'STAFF') return 'FULL';
  if (member.billingAccess) return 'BILLING';
  return firm.staffInvoices ? 'PAYMENTS' : 'NONE';
}

export function visibleInvoices(
  me: CurrentMember,
  access: InvoiceAccess,
): Prisma.InvoiceWhereInput {
  const assignedCase: Prisma.CaseWhereInput = {
    deletedAt: null,
    assignments: { some: { membershipId: me.membershipId } },
  };
  if (me.isAdmin) return { deletedAt: null };
  if (access === 'FULL')
    return {
      deletedAt: null,
      OR: [{ case: assignedCase }, { caseId: null, createdById: me.userId }],
    };
  if (access === 'BILLING') return { deletedAt: null, status: { not: 'DRAFT' } };
  if (access === 'PAYMENTS')
    return { deletedAt: null, status: { not: 'DRAFT' }, case: assignedCase };
  return { id: { in: [] } };
}

export const noInvoiceAccess = () =>
  new AppError('FORBIDDEN', 403, 'Ask an Admin if you need to see invoices.');

export const notAllowed = () => new AppError('FORBIDDEN', 403, 'An Admin or a Lawyer can do this.');
