import { z } from 'zod';
import { CaseStatus } from './enums.js';

/**
 * Case update link for clients (SPEC "Case update link", built 28 Dec 2026). A firm turns it on
 * per case; the client opens `gaskiya.ng/case-update#<token>` and enters a 6-digit code emailed to
 * them. Shows the client title, court, status, next hearing and the latest "Client update", never
 * outcomes, notes, adjournment reasons, documents, parties or suit numbers.
 */
export const CASE_LINK_DAYS = 90;
export const CASE_LINK_CODE_MINUTES = 10;
export const CASE_LINK_LOCK_MINUTES = 60;
export const CASE_LINK_MAX_TRIES = 5;
/** After the right code, the page stays open this long in that browser tab. */
export const CASE_LINK_VIEW_MINUTES = 30;
export const CASE_LINK_PATH = '/case-update';

/** On the public page, the link email and the code email (decided 28 Dec 2026). */
export const ANTI_PHISHING_LINE = 'Gaskiya will never ask for a password or payment on this page.';

export const CLIENT_UPDATE_MAX = 1000;

const ClientTitle = z
  .string()
  .trim()
  .min(2, 'Give the case a title for the client')
  .max(200, 'Keep the title under 200 characters');

/** The lawyer must confirm what the client will see. */
const Confirmed = z.literal(true, {
  error: 'Confirm that this is what the client will see',
});

export const CaseLinkOnBody = z.object({ clientTitle: ClientTitle, confirmed: Confirmed });
export type CaseLinkOnBody = z.input<typeof CaseLinkOnBody>;

export const CaseLinkTitleBody = z.object({ clientTitle: ClientTitle, confirmed: Confirmed });
export type CaseLinkTitleBody = z.input<typeof CaseLinkTitleBody>;

/**
 * Why it can't be turned on (or stopped working):
 * - PLAN: the firm's plan doesn't include it (Firm plan and above; the trial has everything).
 * - NO_CONSENT: the client hasn't agreed to receive updates (recorded on the client).
 * - NO_EMAIL: the client has no email address for the codes.
 */
export const CaseLinkBlock = z.enum(['PLAN', 'NO_CONSENT', 'NO_EMAIL']);
export type CaseLinkBlock = z.infer<typeof CaseLinkBlock>;

export const CASE_LINK_BLOCK_TEXT: Record<CaseLinkBlock, string> = {
  PLAN: 'Client links come with the Firm plan and above.',
  NO_CONSENT: 'Record on the client that they agreed to receive updates first.',
  NO_EMAIL: 'Add an email address for the client first: the codes go there.',
};

/** OFF: never on, or turned off. EXPIRED: 90 days passed without a renewal. */
export const CaseLinkState = z.enum(['OFF', 'ON', 'EXPIRED']);
export type CaseLinkState = z.infer<typeof CaseLinkState>;

export const CaseLinkStatus = z.object({
  state: CaseLinkState,
  blocked: CaseLinkBlock.nullable(),
  /** Lawyers on the case and Admins; Staff see the status only. */
  canManage: z.boolean(),
  /** The case's own title, to pre-fill the client title. */
  caseTitle: z.string(),
  clientTitle: z.string().nullable(),
  /** "c***@gmail.com": where the codes go. */
  clientEmail: z.string().nullable(),
  expiresAt: z.iso.datetime().nullable(),
  createdByName: z.string().nullable(),
  createdAt: z.iso.datetime().nullable(),
  lastViewedAt: z.iso.datetime().nullable(),
  viewCount: z.number(),
  /** Set while 5 wrong codes have locked it. */
  lockedUntil: z.iso.datetime().nullable(),
  /**
   * The link itself, only in the answer that made it (turn on, get a new link, email it). It is
   * stored only as a hash, so it can't be shown again later.
   */
  url: z.string().nullable(),
});
export type CaseLinkStatus = z.infer<typeof CaseLinkStatus>;

// ───────────── Public (the client's page) ─────────────

/** 32 random bytes, base64url. */
export const CaseLinkToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'This link is not complete.');

export const CaseLinkCodeBody = z.object({ token: CaseLinkToken });
export type CaseLinkCodeBody = z.input<typeof CaseLinkCodeBody>;

export const CaseLinkCodeSent = z.object({
  /** "c***@gmail.com" */
  sentTo: z.string(),
  firmName: z.string(),
});
export type CaseLinkCodeSent = z.infer<typeof CaseLinkCodeSent>;

/** Either the emailed code, or the visit token from the last right code (30 minutes). */
export const CaseLinkViewBody = z.union([
  z.object({ token: CaseLinkToken, code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') }),
  z.object({ token: CaseLinkToken, visit: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }),
]);
export type CaseLinkViewBody = z.input<typeof CaseLinkViewBody>;

export const CaseLinkView = z.object({
  firmName: z.string(),
  clientTitle: z.string(),
  /** "High Court of Lagos State, Ikeja Division" */
  court: z.string().nullable(),
  status: CaseStatus,
  nextHearing: z.object({ date: z.string(), time: z.string().nullable() }).nullable(),
  update: z.object({ text: z.string(), date: z.string() }).nullable(),
  /** Keeps the page open in this tab without a new code until `visitExpiresAt`. */
  visit: z.string(),
  visitExpiresAt: z.iso.datetime(),
});
export type CaseLinkView = z.infer<typeof CaseLinkView>;
