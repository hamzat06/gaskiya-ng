import { z } from 'zod';

/**
 * The firm's audit log screen (SPEC "Audit log", Phase 2). Entries are insert-only; this is the
 * read side: filters, the entry shape, and the plain-English wording of each action.
 */

export const AUDIT_AREAS = [
  'cases',
  'clients',
  'hearings',
  'notes',
  'documents',
  'invoices',
  'members',
  'firm',
  'data',
  'billing',
  'security',
] as const;
export const AuditArea = z.enum(AUDIT_AREAS);
export type AuditArea = z.infer<typeof AuditArea>;

export const AUDIT_AREA_LABEL: Record<AuditArea, string> = {
  cases: 'Cases',
  clients: 'Clients',
  hearings: 'Hearings',
  notes: 'Notes',
  documents: 'Documents',
  invoices: 'Invoices',
  members: 'Members and invites',
  firm: 'Firm settings and trash',
  data: 'Imports and exports',
  billing: 'Billing',
  security: 'Sign-in and security',
};

/** Sign-ins to the firm and the firm's two-step rules: "Sign-in and security". */
const SECURITY_ACTIONS = new Set([
  'firm.signed_in',
  'firm.sign_in_failed',
  'firm.signed_out',
  'firm.two_step_required',
  'firm.two_step_not_required',
  'member.two_step_reset',
]);

/** Which area an action belongs to. */
export function auditArea(action: string): AuditArea {
  if (SECURITY_ACTIONS.has(action)) return 'security';
  const prefix = action.split('.')[0];
  switch (prefix) {
    case 'case':
      return 'cases';
    case 'client':
      return 'clients';
    case 'hearing':
      return 'hearings';
    case 'note':
      return 'notes';
    case 'document':
      return 'documents';
    case 'invoice':
      return 'invoices';
    case 'member':
    case 'invite':
      return 'members';
    case 'billing':
    case 'subscription':
    case 'storage_pack':
      return 'billing';
    case 'import':
    case 'export':
      return 'data';
    default:
      return 'firm';
  }
}

/** The actions in an area, for filtering in the database. */
export function auditActionPrefixes(area: AuditArea): { prefixes: string[]; exact: string[] } {
  switch (area) {
    case 'cases':
      return { prefixes: ['case.'], exact: [] };
    case 'clients':
      return { prefixes: ['client.'], exact: [] };
    case 'hearings':
      return { prefixes: ['hearing.'], exact: [] };
    case 'notes':
      return { prefixes: ['note.'], exact: [] };
    case 'documents':
      return { prefixes: ['document.'], exact: [] };
    case 'invoices':
      return { prefixes: ['invoice.'], exact: [] };
    case 'members':
      return { prefixes: ['member.', 'invite.'], exact: [] };
    case 'billing':
      return { prefixes: ['billing.', 'subscription.'], exact: [] };
    case 'security':
      return { prefixes: [], exact: [...SECURITY_ACTIONS] };
    case 'firm':
      return { prefixes: ['firm.', 'trash.'], exact: [] };
    case 'data':
      return { prefixes: ['import.', 'export.'], exact: [] };
  }
}

/** What happened, as a sentence without the person ("Ada Admin · Created a case"). */
export const AUDIT_ACTION_LABEL: Record<string, string> = {
  'case.created': 'Created a case',
  'case.updated': 'Edited a case',
  'case.assignees_changed': 'Changed who is assigned to a case',
  'case.trashed': 'Moved a case to trash',
  'case.restored': 'Restored a case from trash',
  'case.link_turned_on': 'Turned on the client link',
  'case.link_title_changed': 'Changed the title the client sees',
  'case.link_new': 'Made a new client link (the old one stopped working)',
  'case.link_sent': 'Emailed the client link to the client',
  'case.link_renewed': 'Renewed the client link for 90 days',
  'case.link_turned_off': 'Turned off the client link',
  'case.link_code_sent': 'Client asked for a code for the case link',
  'case.link_code_wrong': 'Wrong code on the client link',
  'case.link_locked': 'Client link locked for an hour after 5 wrong codes',
  'case.link_viewed': 'Client viewed the case link',
  'client.created': 'Added a client',
  'client.updated': 'Edited a client',
  'client.trashed': 'Moved a client to trash',
  'client.restored': 'Restored a client from trash',
  'client.updates_agreed': 'Recorded that a client agreed to receive updates',
  'client.updates_withdrawn': 'Recorded that a client no longer agrees to updates',
  'hearing.created': 'Added a hearing',
  'hearing.updated': 'Edited a hearing',
  'hearing.cancelled': 'Cancelled a hearing',
  'hearing.deleted': 'Deleted a hearing',
  'hearing.outcome_recorded': 'Recorded a hearing outcome',
  'hearing.outcome_corrected': 'Corrected a hearing outcome',
  'hearing.client_told': 'Sent the client an update about a hearing',
  'note.created': 'Added a case note',
  'note.edited': 'Edited a case note',
  'document.uploaded': 'Uploaded a document',
  'document.updated': 'Edited a document’s details',
  'document.viewed': 'Viewed a document',
  'document.downloaded': 'Downloaded a document',
  'document.trashed': 'Moved a document to trash',
  'document.restored': 'Restored a document from trash',
  'document.deleted_forever': 'Deleted a document for good from Trash',
  'trash.emptied': 'Emptied the documents in Trash',
  'member.role_changed': 'Changed a member’s role',
  'member.billing_access_on': 'Gave a member Billing access',
  'member.billing_access_off': 'Took away a member’s Billing access',
  'member.removed': 'Removed a member',
  'member.reactivated': 'Reactivated a member',
  'member.left': 'Left the firm',
  'member.left_account_closed': 'Left the firm (closed their account)',
  'member.two_step_reset': 'Reset a member’s two-step login',
  'invite.created': 'Sent an invite',
  'invite.resent': 'Resent an invite',
  'invite.cancelled': 'Cancelled an invite',
  'invite.accepted': 'Accepted an invite and joined',
  'firm.created': 'Created the firm',
  'firm.updated': 'Edited the firm’s details',
  'firm.logo_changed': 'Changed the firm’s logo',
  'firm.logo_removed': 'Removed the firm’s logo',
  'firm.closed': 'Closed the firm',
  'firm.reopened': 'Reopened the firm',
  'firm.purged': 'Deleted the firm’s records for good',
  'firm.founding_marked': 'Marked as a founding firm',
  'firm.founding_unmarked': 'No longer a founding firm',
  'firm.trial_extended': 'Trial extended by Gaskiya',
  'firm.two_step_required': 'Required two-step login for everyone',
  'firm.two_step_not_required': 'Stopped requiring two-step login',
  'firm.client_updates_on': 'Switched on updates to clients',
  'firm.client_updates_off': 'Switched off updates to clients',
  'firm.staff_client_updates_on': 'Let Staff on a case send client updates',
  'firm.staff_client_updates_off': 'Stopped Staff sending client updates',
  'firm.signed_in': 'Signed in to the firm',
  'firm.sign_in_failed': 'Tried to sign in to the firm (wrong password)',
  'firm.signed_out': 'Logged out of the firm',
  'trash.purged': 'Emptied old items from trash',
  'invoice.created': 'Created an invoice',
  'invoice.updated': 'Edited a draft invoice',
  'invoice.sent': 'Sent an invoice',
  'invoice.emailed': 'Emailed an invoice to the client again',
  'invoice.cancelled': 'Cancelled an invoice',
  'invoice.trashed': 'Moved a draft invoice to trash',
  'invoice.restored': 'Restored a draft invoice from trash',
  'invoice.payment_recorded': 'Recorded a payment',
  'invoice.payment_reversed': 'Reversed a payment',
  'invoice.reminder_sent': 'Emailed the client an overdue reminder',
  'invoice.reminders_stopped': 'Stopped reminders for an invoice',
  'invoice.reminders_restarted': 'Turned reminders back on for an invoice',
  'firm.invoice_settings_updated': 'Changed the invoice settings',
  'firm.invoice_reminders_on': 'Turned on overdue reminders to clients',
  'firm.invoice_reminders_off': 'Turned off overdue reminders to clients',
  'firm.staff_invoices_on': 'Let Staff view invoices and record payments',
  'firm.staff_invoices_off': 'Stopped Staff viewing invoices and recording payments',
  'billing.plan_paid': 'Paid for a plan',
  'billing.plan_upgraded': 'Upgraded the plan',
  'billing.change_scheduled': 'Scheduled a plan change',
  'billing.change_applied': 'Plan change took effect',
  'billing.cancelled': 'Cancelled the subscription',
  'billing.resumed': 'Resumed the subscription',
  'billing.renewed': 'Subscription renewed',
  'billing.payment_failed': 'A payment failed',
  'billing.expired': 'Subscription ended',
  'billing.ended': 'Subscription ended',
  'billing.founding_ended': 'Founding price ended',
  'billing.founding_discount_started': 'Founding price started: 50% off for 12 months',
  'billing.founding_step_down_notice': 'Told the Admins the founding price steps down to 25% off',
  'billing.invites_cancelled_for_seats': 'Invites cancelled to fit the plan’s seats',
  'billing.double_renewal_stopped': 'A duplicate renewal was stopped',
  'billing.unclear_subscription_owner':
    'A Paystack renewal on a shared billing email had no clear owner (not stopped)',
  'billing.unclear_subscription_owner_cleared': 'The renewal with no clear owner was resolved',
  'billing.pack_bought': 'Added a storage pack',
  'billing.pack_renewed': 'Storage pack renewed',
  'billing.pack_payment_failed': 'A storage pack payment failed',
  'billing.pack_stopped': 'Storage pack set not to renew',
  'billing.pack_ended': 'Storage pack ended',
  'billing.pack_renewal_adopted': 'A storage pack’s renewal was found and saved',
  'billing.double_pack_renewal_stopped': 'An extra storage pack renewal was stopped',
  'subscription.disable': 'Subscription switched off at Paystack',
  'subscription.not_renew': 'Subscription set not to renew at Paystack',
  'import.uploaded': 'Uploaded a file to import',
  'import.cancelled': 'Cancelled an import',
  'import.confirmed': 'Confirmed an import',
  'import.done': 'An import finished',
  'import.undone': 'Undid an import',
  'export.requested': 'Asked for an Excel export',
  'export.downloaded': 'Downloaded an Excel export',
  'export.analytics_downloaded': 'Downloaded the Analytics figures as Excel',
  'firm.lawyers_export_clients_on': 'Let Lawyers export the client list',
  'firm.lawyers_export_clients_off': 'Stopped Lawyers exporting the client list',
};

/** The sentence for an action; unknown ones read from their name ("case.archived" → "Case archived"). */
export function auditSentence(action: string): string {
  const known = AUDIT_ACTION_LABEL[action];
  if (known) return known;
  const words = action.replace(/[._]/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const DateKey = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
  }, 'Pick a real date');

/** The records the log can be narrowed to ("History" on a case, client or document). */
export const AuditRecordKind = z.enum(['case', 'client', 'document']);
export type AuditRecordKind = z.infer<typeof AuditRecordKind>;

export const AuditQuery = z
  .object({
    /** Lagos calendar dates, inclusive. */
    from: DateKey.optional(),
    to: DateKey.optional(),
    userId: z.uuid().optional(),
    area: AuditArea.optional(),
    record: AuditRecordKind.optional(),
    recordId: z.uuid().optional(),
    /** From the previous page's `nextCursor`. */
    cursor: z.string().max(200).optional(),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    message: 'The start date must be on or before the end date',
    path: ['to'],
  })
  .refine((q) => !!q.record === !!q.recordId, {
    message: 'Give both the record type and its id',
    path: ['recordId'],
  });
export type AuditQuery = z.input<typeof AuditQuery>;

/** Entries per page. */
export const AUDIT_PAGE_SIZE = 50;

export const AuditEntry = z.object({
  id: z.string(),
  at: z.iso.datetime(),
  /** Who did it: the name stored at the time, labelled "(former member)" if they've gone. */
  actor: z.object({ id: z.string().nullable(), name: z.string() }),
  action: z.string(),
  area: AuditArea,
  /** e.g. "Edited a case". */
  sentence: z.string(),
  /** The record it was about, named from the live record (never copied into the log). */
  record: z
    .object({
      kind: z.string(),
      id: z.string(),
      /** Null when the record no longer exists. */
      name: z.string().nullable(),
      /** A page in the app, for cases, clients and documents. */
      href: z.string().nullable(),
      trashed: z.boolean(),
    })
    .nullable(),
  /** Plain-word details: "Changed: status, court", "Status: Active → Closed", "Role: Lawyer". */
  details: z.array(z.string()),
  ip: z.string().nullable(),
});
export type AuditEntry = z.infer<typeof AuditEntry>;

export const AuditResponse = z.object({
  entries: z.array(AuditEntry),
  nextCursor: z.string().nullable(),
});
export type AuditResponse = z.infer<typeof AuditResponse>;

/** Everyone who appears in the firm's log, current and former, for the Person filter. */
export const AuditPeopleResponse = z.object({
  people: z.array(z.object({ userId: z.string(), name: z.string() })),
});
export type AuditPeopleResponse = z.infer<typeof AuditPeopleResponse>;
