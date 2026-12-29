/**
 * What counts as work in a firm (decided 29 Dec 2026): a member creating or changing cases,
 * clients, hearings (outcomes included), notes, documents or invoices. Signing in, viewing or
 * downloading isn't work; neither is anything Gaskiya or a client (case link) does. Used for firm
 * health and the "quiet" attention items. Audit entries with a user id only.
 */
export const WORK_ACTIONS = [
  'case.created',
  'case.updated',
  'case.assignees_changed',
  'case.trashed',
  'case.restored',
  'case.link_turned_on',
  'case.link_title_changed',
  'case.link_new',
  'case.link_sent',
  'case.link_renewed',
  'case.link_turned_off',
  'client.created',
  'client.updated',
  'client.trashed',
  'client.restored',
  'client.updates_agreed',
  'client.updates_withdrawn',
  'hearing.created',
  'hearing.updated',
  'hearing.cancelled',
  'hearing.deleted',
  'hearing.client_told',
  'hearing.outcome_recorded',
  'hearing.outcome_corrected',
  'note.created',
  'note.edited',
  'document.uploaded',
  'document.updated',
  'document.trashed',
  'document.restored',
  'invoice.created',
  'invoice.updated',
  'invoice.sent',
  'invoice.emailed',
  'invoice.cancelled',
  'invoice.trashed',
  'invoice.restored',
  'invoice.payment_recorded',
  'invoice.payment_reversed',
  'invoice.reminders_stopped',
  'invoice.reminders_restarted',
] as const;

export const SIGN_IN_ACTION = 'firm.signed_in';

/** Prisma filter: work by a member (not Gaskiya, not a client). */
export const workWhere = { action: { in: [...WORK_ACTIONS] }, userId: { not: null } };
