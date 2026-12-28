import type { InvoiceAccess } from '@gaskiya/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { CurrentMember } from '../common/context/current-member.js';
import { AppError } from '../common/http/app-error.js';

/**
 * Who sees invoices (decided 28 Dec 2026):
 * - Admins: every invoice in the firm.
 * - Lawyers: invoices on cases they're assigned to, plus invoices with no case that they created.
 * - Staff: none, unless an Admin turns on "Staff can view invoices and record payments"; then
 *   sent invoices on cases they're assigned to. Staff never create, send or cancel.
 * Firm isolation is separate: the scoped Prisma client adds firm_id.
 */
export function invoiceAccess(me: CurrentMember, staffInvoices: boolean): InvoiceAccess {
  if (me.role !== 'STAFF') return 'FULL';
  return staffInvoices ? 'PAYMENTS' : 'NONE';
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
  if (access === 'PAYMENTS')
    return { deletedAt: null, status: { not: 'DRAFT' }, case: assignedCase };
  return { id: { in: [] } };
}

export const noInvoiceAccess = () =>
  new AppError('FORBIDDEN', 403, 'Ask an Admin if you need to see invoices.');

export const notAllowed = () => new AppError('FORBIDDEN', 403, 'An Admin or a Lawyer can do this.');
