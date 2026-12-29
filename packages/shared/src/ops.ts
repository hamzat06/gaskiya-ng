import { z } from 'zod';
import { BillingPaymentKind, StoragePackStatus } from './billing.js';
import { BillingInterval, Plan, Role, SubscriptionStatus } from './enums.js';
import { StoragePackSize } from './plans.js';
import { DateKey } from './dates.js';

/**
 * Operator console (decided 28 Dec 2026): Gaskiya's own staff on ops.gaskiya.ng, separate from
 * firm accounts. Firms appear with counts, statuses, plans, dates and money only: never a case,
 * client, note, document or invoice line, and never a member's name or email.
 */

// ───────────── Sign-in ─────────────

export const OpsLoginBody = z.object({
  email: z
    .email()
    .max(254)
    .transform((e) => e.toLowerCase()),
  password: z.string().min(1).max(200),
});
export type OpsLoginBody = z.input<typeof OpsLoginBody>;

/** After a right password: set up two-step (first time) or enter the code. */
export const OpsLoginStep = z.object({
  next: z.enum(['setup', 'code']),
  /** Short-lived (5 minutes); proves the password step. Not a session. */
  ticket: z.string(),
});
export type OpsLoginStep = z.infer<typeof OpsLoginStep>;

export const OpsTicketBody = z.object({ ticket: z.string().min(1).max(2000) });
export type OpsTicketBody = z.input<typeof OpsTicketBody>;

export const OpsCodeBody = z.object({
  ticket: z.string().min(1).max(2000),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code'),
});
export type OpsCodeBody = z.input<typeof OpsCodeBody>;

export const OpsSetupInfo = z.object({ secret: z.string(), otpauthUrl: z.string() });
export type OpsSetupInfo = z.infer<typeof OpsSetupInfo>;

export const OpsMe = z.object({ id: z.string(), name: z.string(), email: z.string() });
export type OpsMe = z.infer<typeof OpsMe>;

// ───────────── Firms ─────────────

/** Status as the console shows it: the subscription status, or CLOSED for a closed firm. */
export const OpsFirmStatus = z.enum([...SubscriptionStatus.options, 'CLOSED']);
export type OpsFirmStatus = z.infer<typeof OpsFirmStatus>;

/**
 * Firm health (decided 29 Dec 2026), for open firms only (trial, paying, grace). Work is a member
 * creating or changing cases, clients, hearings, notes, documents or invoices; signing in isn't.
 * Healthy: work in the last 7 days. Quiet: none in 7 days. At risk: paying with none in 14 days,
 * or in grace.
 */
export const OpsHealth = z.enum(['HEALTHY', 'QUIET', 'AT_RISK']);
export type OpsHealth = z.infer<typeof OpsHealth>;

export const OPS_HEALTH_LABEL: Record<OpsHealth, string> = {
  HEALTHY: 'Healthy',
  QUIET: 'Quiet',
  AT_RISK: 'At risk',
};

export const OpsFirmHealth = z.object({
  /** Null for a firm that isn't open (expired, cancelled or closed): its status says enough. */
  status: OpsHealth.nullable(),
  /** Counts for the last 7 Lagos days, today included (the firm page's first week). */
  work7: z.number(),
  hearings7: z.number(),
  cases7: z.number(),
  signIns7: z.number(),
  lastWorkAt: z.iso.datetime().nullable(),
  /** Paying, members signed in during the last 14 days, and no work in that time. */
  signingInNoWork: z.boolean(),
});
export type OpsFirmHealth = z.infer<typeof OpsFirmHealth>;

export const OpsFirmRow = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  plan: Plan.nullable(),
  interval: BillingInterval.nullable(),
  status: OpsFirmStatus,
  trialEndsAt: z.iso.datetime(),
  seats: z.object({ used: z.number(), limit: z.number().nullable() }),
  storage: z.object({ usedBytes: z.number(), limitBytes: z.number().nullable() }),
  founding: z.boolean(),
  createdAt: z.iso.datetime(),
  /** Newest entry in the firm's audit log (sign-ins included). */
  lastActivityAt: z.iso.datetime().nullable(),
  health: OpsFirmHealth,
});
export type OpsFirmRow = z.infer<typeof OpsFirmRow>;

export const OpsFirmSort = z.enum(['created', 'name', 'trialEnds', 'lastWork', 'storage']);
export type OpsFirmSort = z.infer<typeof OpsFirmSort>;

/** Each sort's natural direction, used when `dir` is left out. */
export const OPS_FIRM_SORT_DIR: Record<OpsFirmSort, 'asc' | 'desc'> = {
  created: 'desc',
  name: 'asc',
  trialEnds: 'asc',
  lastWork: 'desc',
  storage: 'desc',
};

/** Every console list pages the same way (decided 29 Dec 2026): 25, 50 or 100 rows a page. */
export const OPS_PAGE_SIZES = [25, 50, 100] as const;
export const OPS_DEFAULT_PAGE_SIZE = 25;
const opsPaging = {
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine((n) => (OPS_PAGE_SIZES as readonly number[]).includes(n), 'Rows a page: 25, 50 or 100')
    .default(OPS_DEFAULT_PAGE_SIZE),
};
const opsPageMeta = { total: z.number(), page: z.number(), pageSize: z.number() };

export const OpsFirmsQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: OpsFirmStatus.optional(),
  health: OpsHealth.optional(),
  founding: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  /** On trial, ending in the next 7 days. */
  trialEnds: z.enum(['7d']).optional(),
  sort: OpsFirmSort.default('created'),
  dir: z.enum(['asc', 'desc']).optional(),
  ...opsPaging,
});
export type OpsFirmsQuery = z.input<typeof OpsFirmsQuery>;

export const OpsFirmsPage = z.object({ firms: z.array(OpsFirmRow), ...opsPageMeta });
export type OpsFirmsPage = z.infer<typeof OpsFirmsPage>;

export const OpsFirmDetail = OpsFirmRow.extend({
  firmEmail: z.string(),
  signupType: z.enum(['SOLO', 'FIRM']),
  foundingMarkedAt: z.iso.datetime().nullable(),
  /** A founding firm's discount now: HALF (50% off, first 12 months) or QUARTER (25%, for as long as it stays subscribed). */
  foundingTier: z.enum(['HALF', 'QUARTER']).nullable(),
  /** Start of its first period paid at the founding price; null until it pays. */
  foundingDiscountStartedAt: z.iso.datetime().nullable(),
  /** 12 months later: renewals from then on are at 25% off. */
  foundingStepDownAt: z.iso.datetime().nullable(),
  closedAt: z.iso.datetime().nullable(),
  /** Counts only, by role. */
  members: z.array(z.object({ role: Role, active: z.number(), deactivated: z.number() })),
  pendingInvites: z.number(),
  subscription: z
    .object({
      plan: Plan,
      interval: BillingInterval,
      status: SubscriptionStatus,
      currentPeriodEnd: z.iso.datetime().nullable(),
      graceUntil: z.iso.datetime().nullable(),
      cancelAtPeriodEnd: z.boolean(),
      pendingPlan: Plan.nullable(),
      renewalSwitchInProgress: z.boolean(),
    })
    .nullable(),
  /** Storage packs (SPEC "Storage packs"): sizes, statuses and dates only. */
  storagePacks: z.array(
    z.object({
      size: StoragePackSize,
      interval: BillingInterval,
      status: StoragePackStatus,
      paidUntil: z.iso.datetime().nullable(),
      /** A pack in grace (renewal failed): it counts until here. */
      graceUntil: z.iso.datetime().nullable(),
      counts: z.boolean(),
    }),
  ),
  payments: z.array(
    z.object({
      paidAt: z.iso.datetime(),
      kind: BillingPaymentKind,
      /** null for a storage pack. */
      plan: Plan.nullable(),
      packSize: StoragePackSize.nullable(),
      interval: BillingInterval,
      amountKobo: z.number(),
      reference: z.string().nullable(),
    }),
  ),
  failedCheckouts: z.array(
    z.object({ createdAt: z.iso.datetime(), plan: Plan, amountKobo: z.number() }),
  ),
  /** Renewal-guard alerts: the action and when, nothing else. */
  guardAlerts: z.array(z.object({ action: z.string(), at: z.iso.datetime() })),
  /** Trial extension is offered (on trial, or expired without ever paying). */
  canExtendTrial: z.boolean(),
  /**
   * The last 8 weeks, newest first: 7 Lagos days each, today in the first, no overlap and no gap
   * ("23–29 Dec", then "16–22 Dec"). Counts only.
   */
  weeks: z.array(
    z.object({
      /** Lagos dates, both included. */
      from: z.string(),
      to: z.string(),
      hearings: z.number(),
      cases: z.number(),
      work: z.number(),
      signIns: z.number(),
    }),
  ),
});
export type OpsFirmDetail = z.infer<typeof OpsFirmDetail>;

// ───────────── Dashboard and operations ─────────────

/** Today's emails against EMAIL_DAILY_LIMIT: ok below 70 %, warn from 70 %, high from 90 %. */
export const OpsEmailLevel = z.enum(['ok', 'warn', 'high']);
export type OpsEmailLevel = z.infer<typeof OpsEmailLevel>;

export const OpsEmailToday = z.object({
  sent: z.number(),
  limit: z.number(),
  level: OpsEmailLevel,
});
export type OpsEmailToday = z.infer<typeof OpsEmailToday>;

// ───────────── Needs attention, KPI history, activation (decided 29 Dec 2026) ─────────────

/** The Dashboard shows this many attention items, then "+N more". */
export const OPS_ATTENTION_MAX = 10;

export const OpsAttentionKind = z.enum([
  'GRACE',
  'PAYMENT_FAILED',
  'RENEWAL_GUARD',
  /** A renewal guard run failed after all its retries (Urgent). */
  'GUARD_DOWN',
  /** The renewal guard found a plan subscription it can't tell the owner of (Urgent). */
  'UNCLEAR_OWNER',
  /** The latest storage check found rows missing their file, or failed. */
  'STORAGE_CHECK',
  'QUIET_TRIAL',
  'NO_WORK',
  'FAILED_JOBS',
  'EMAIL',
  'BACKUP',
]);
export type OpsAttentionKind = z.infer<typeof OpsAttentionKind>;

/** One thing for an operator to look at. Firms appear by name and address only. */
export const OpsAttentionItem = z.object({
  kind: OpsAttentionKind,
  level: z.enum(['URGENT', 'CHECK']),
  title: z.string(),
  detail: z.string(),
  firm: z.object({ id: z.string(), name: z.string(), slug: z.string() }).nullable(),
  /** A console path: the firm's page or Operations. */
  href: z.string(),
  at: z.iso.datetime().nullable(),
});
export type OpsAttentionItem = z.infer<typeof OpsAttentionItem>;

export const OpsMetricKey = z.enum([
  'firms',
  'trials',
  'paying',
  'mrr',
  'atRisk',
  'signups',
  'conversions',
  'cancellations',
]);
export type OpsMetricKey = z.infer<typeof OpsMetricKey>;

export const OPS_METRIC_LABEL: Record<OpsMetricKey, string> = {
  firms: 'Firms',
  trials: 'On trial',
  paying: 'Paying',
  mrr: 'MRR',
  atRisk: 'At-risk MRR',
  signups: 'Sign-ups, 30 days',
  conversions: 'Trial → paid, 30 days',
  cancellations: 'Cancellations, 30 days',
};

/** Whether a rise is good news. Cancellations and at-risk MRR: lower is better. */
export const OPS_METRIC_HIGHER_IS_BETTER: Record<OpsMetricKey, boolean> = {
  firms: true,
  trials: true,
  paying: true,
  mrr: true,
  atRisk: false,
  signups: true,
  conversions: true,
  cancellations: false,
};

/**
 * The change on 30 days ago. Colour follows good or bad news, not up or down: a rise in
 * cancellations is bad (red), a fall in at-risk MRR is good (green).
 */
export function opsMetricChange(
  key: OpsMetricKey,
  value: number,
  previous: number | null,
): { diff: number | null; tone: 'good' | 'bad' | null } {
  if (previous === null) return { diff: null, tone: null };
  const diff = value - previous;
  if (diff === 0) return { diff, tone: null };
  return { diff, tone: diff > 0 === OPS_METRIC_HIGHER_IS_BETTER[key] ? 'good' : 'bad' };
}

/** A KPI tile: today's value, the value 30 days ago, and 90 days of history (oldest first). */
export const OpsMetric = z.object({
  key: OpsMetricKey,
  /** Kobo for mrr and atRisk; a count otherwise. */
  value: z.number(),
  previous: z.number().nullable(),
  series: z.array(
    z.object({ date: z.string(), value: z.number().nullable(), estimated: z.boolean() }),
  ),
});
export type OpsMetric = z.infer<typeof OpsMetric>;

export const OpsMetrics = z.object({
  asOf: z.iso.datetime(),
  metrics: z.array(OpsMetric),
});
export type OpsMetrics = z.infer<typeof OpsMetrics>;

export const OpsFunnelStep = z.enum([
  'SIGNED_UP',
  'VERIFIED',
  'FIRST_CLIENT',
  'FIRST_CASE',
  'FIRST_HEARING',
  'INVITED',
  'PAID',
]);
export type OpsFunnelStep = z.infer<typeof OpsFunnelStep>;

export const OPS_FUNNEL_LABEL: Record<OpsFunnelStep, string> = {
  SIGNED_UP: 'Signed up',
  VERIFIED: 'Email verified',
  FIRST_CLIENT: 'First client',
  FIRST_CASE: 'First case',
  FIRST_HEARING: 'First hearing',
  INVITED: 'Invited a colleague',
  PAID: 'Paid',
};

/** Firms that signed up in the period and reached each step (any order). Counts only. */
export const OpsFunnel = z.object({
  days: z.number(),
  from: z.string(),
  steps: z.array(z.object({ step: OpsFunnelStep, count: z.number() })),
});
export type OpsFunnel = z.infer<typeof OpsFunnel>;

export const OpsDashboard = z.object({
  firms: z.object({
    total: z.number(),
    trial: z.number(),
    paying: z.number(),
    grace: z.number(),
    expired: z.number(),
    cancelled: z.number(),
    closed: z.number(),
  }),
  /** Monthly recurring revenue from ACTIVE subscriptions: annual / 12, founding firms at their tier now (50% or 25% off). Storage packs that renew are included. */
  mrrKobo: z.number(),
  /** Of mrrKobo, from storage packs (ACTIVE packs, annual / 12). */
  packMrrKobo: z.number(),
  /** The same for firms in grace (a failed renewal): at risk, not counted in MRR. */
  atRiskKobo: z.number(),
  enterprise: z.number(),
  trialsEnding: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      slug: z.string(),
      trialEndsAt: z.iso.datetime(),
      health: OpsHealth.nullable(),
      signIns7: z.number(),
    }),
  ),
  /** Founding firms marked, of MAX_FOUNDING_FIRMS. */
  foundingUsed: z.number(),
  /** Of those, at 50% off now (including marked firms that haven't paid yet) and at 25%. */
  foundingAtHalf: z.number(),
  foundingAtQuarter: z.number(),
  /** Open firms by health. */
  health: z.object({ healthy: z.number(), quiet: z.number(), atRisk: z.number() }),
  failedPayments: z.object({ inGrace: z.number(), failedCheckouts30d: z.number() }),
  signups30d: z.number(),
  email: OpsEmailToday,
  /** Most urgent first, at most OPS_ATTENTION_MAX; `total` counts them all. */
  attention: z.object({ items: z.array(OpsAttentionItem), total: z.number() }),
});
export type OpsDashboard = z.infer<typeof OpsDashboard>;

export const OpsOperations = z.object({
  email: OpsEmailToday.extend({
    /** Oldest first, 30 Lagos days, today last. */
    days: z.array(z.object({ date: z.string(), sent: z.number(), failed: z.number() })),
  }),
  failedJobCounts: z.array(z.object({ queue: z.string(), count: z.number() })),
  /** Newest first. The error's first line with emails, numbers, tokens and query strings hidden. */
  failedJobs: z.array(
    z.object({
      queue: z.string(),
      name: z.string(),
      id: z.string(),
      failedAt: z.iso.datetime().nullable(),
      attempts: z.number(),
      firmSlug: z.string().nullable(),
      error: z.string(),
    }),
  ),
  backups: z.array(
    z.object({
      name: z.string(),
      status: z.enum(['running', 'ok', 'skipped', 'failed']),
      bytes: z.number().nullable(),
      startedAt: z.iso.datetime(),
      finishedAt: z.iso.datetime().nullable(),
      error: z.string().nullable(),
    }),
  ),
  /** The latest storage check (weekly): files with no row, rows missing their file. */
  storageCheck: z
    .object({
      dryRun: z.boolean(),
      status: z.enum(['running', 'ok', 'failed']),
      objects: z.number(),
      orphans: z.number(),
      orphanBytes: z.number(),
      deleted: z.number(),
      missingTotal: z.number(),
      /** By firm (address only) and kind of file; never a file name. */
      missing: z.array(
        z.object({
          firmSlug: z.string().nullable(),
          kind: z.enum(['DOCUMENT', 'LOGO', 'IMPORT', 'EXPORT']),
          count: z.number(),
        }),
      ),
      startedAt: z.iso.datetime(),
      finishedAt: z.iso.datetime().nullable(),
      error: z.string().nullable(),
    })
    .nullable(),
});
export type OpsOperations = z.infer<typeof OpsOperations>;

// ───────────── Enquiries and activity ─────────────

export const OpsEnquiry = z.object({
  id: z.string(),
  name: z.string(),
  firmName: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  firmSize: z.string(),
  message: z.string().nullable(),
  /** Sent from inside a firm (Settings → Billing). */
  fromFirmSlug: z.string().nullable(),
  createdAt: z.iso.datetime(),
  handledAt: z.iso.datetime().nullable(),
  handledByName: z.string().nullable(),
});
export type OpsEnquiry = z.infer<typeof OpsEnquiry>;

export const OpsEnquirySort = z.enum(['received', 'firm']);
export type OpsEnquirySort = z.infer<typeof OpsEnquirySort>;
/** Each sort's first direction: newest first, firm A to Z. */
export const OPS_ENQUIRY_SORT_DIR: Record<OpsEnquirySort, 'asc' | 'desc'> = {
  received: 'desc',
  firm: 'asc',
};

export const OpsEnquiriesQuery = z.object({
  status: z.enum(['open', 'handled', 'all']).default('open'),
  sort: OpsEnquirySort.default('received'),
  dir: z.enum(['asc', 'desc']).optional(),
  ...opsPaging,
});
export type OpsEnquiriesQuery = z.input<typeof OpsEnquiriesQuery>;

export const OpsEnquiriesPage = z.object({ enquiries: z.array(OpsEnquiry), ...opsPageMeta });
export type OpsEnquiriesPage = z.infer<typeof OpsEnquiriesPage>;

export const OpsEnquiryHandledBody = z.object({ handled: z.boolean() });
export type OpsEnquiryHandledBody = z.input<typeof OpsEnquiryHandledBody>;

export const OpsAuditEntry = z.object({
  id: z.string(),
  operatorName: z.string(),
  action: z.string(),
  firm: z.object({ id: z.string(), name: z.string(), slug: z.string() }).nullable(),
  target: z.string().nullable(),
  reason: z.string().nullable(),
  detail: z.record(z.string(), z.unknown()).nullable(),
  ip: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type OpsAuditEntry = z.infer<typeof OpsAuditEntry>;

/** Sign-in entries on Activity; everything else is an action (decided 29 Dec 2026). */
export const OPS_SIGN_IN_ACTIONS = [
  'ops.signed_in',
  'ops.sign_in_failed',
  'ops.signed_out',
  'ops.two_step_set_up',
  'ops.session_reuse',
];

export const OpsActivityKind = z.enum(['actions', 'signins', 'all']);
export type OpsActivityKind = z.infer<typeof OpsActivityKind>;

export const OpsAuditQuery = z.object({
  /** Actions (the default), sign-ins, or all. */
  kind: OpsActivityKind.default('actions'),
  firmId: z.uuid().optional(),
  ...opsPaging,
});
export type OpsAuditQuery = z.input<typeof OpsAuditQuery>;

/** Newest first. */
export const OpsAuditPage = z.object({ entries: z.array(OpsAuditEntry), ...opsPageMeta });
export type OpsAuditPage = z.infer<typeof OpsAuditPage>;

/** Plain words for the Activity screen. */
export const OPS_ACTION_LABEL: Record<string, string> = {
  'ops.signed_in': 'Signed in',
  'ops.sign_in_failed': 'Sign-in failed',
  'ops.signed_out': 'Signed out',
  'ops.two_step_set_up': 'Set up two-step login',
  'ops.two_step_reset': 'Two-step login reset (command line)',
  'ops.operator_created': 'Operator created (command line)',
  'ops.session_reuse': 'Session ended: an old sign-in token was reused',
  'ops.founding_marked': 'Marked as a founding firm',
  'ops.founding_unmarked': 'Unmarked as a founding firm',
  'ops.trial_extended': 'Extended the trial',
  'ops.verification_resent': 'Resent the verification email',
  'ops.invite_resent': 'Resent an invite',
  'ops.resend_nothing': 'Tried to resend: nothing pending for that address',
  'ops.enquiry_handled': 'Marked an enquiry handled',
  'ops.enquiry_reopened': 'Marked an enquiry open again',
  'ops.metrics_backfilled': 'Filled in past KPI days (command line)',
};

// ───────────── Actions (each needs a reason) ─────────────

export const OpsReason = z
  .string()
  .trim()
  .min(10, 'Say why in at least 10 characters')
  .max(500, 'Keep the reason under 500 characters');

export const OpsFoundingBody = z.object({ on: z.boolean(), reason: OpsReason });
export type OpsFoundingBody = z.input<typeof OpsFoundingBody>;

/**
 * "Extend trial" (30 Dec 2026): the operator picks the new last day of the trial, a Lagos date
 * from tomorrow to at most this many days from today. The trial runs to the end of that day.
 */
export const OPS_MAX_TRIAL_END_DAYS = 60;

export const OpsExtendTrialBody = z.object({
  endsOn: DateKey,
  reason: OpsReason,
});
export type OpsExtendTrialBody = z.input<typeof OpsExtendTrialBody>;

export const OpsResendBody = z.object({
  email: z
    .email()
    .max(254)
    .transform((e) => e.toLowerCase()),
  reason: OpsReason,
});
export type OpsResendBody = z.input<typeof OpsResendBody>;

export const OpsResendResult = z.object({
  /** What went: the member's verification code, the pending invite, or nothing to resend. */
  sent: z.enum(['verification', 'invite', 'nothing']),
  /** The address as recorded, masked: "a***@okafor.com". */
  masked: z.string(),
});
export type OpsResendResult = z.infer<typeof OpsResendResult>;

/** "adaeze@okafor.com" → "a***@okafor.com". */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '***';
  return `${email[0]}***${email.slice(at)}`;
}
