/**
 * Gaskiya's own email addresses (decided 30 Dec 2026; CLAUDE.md "Email addresses" is the source of
 * truth). One Zoho mailbox with aliases on gaskiya.ng. Every address the product or the site shows
 * or sends to comes from here; nothing types one in again.
 *
 * Transactional email is *sent* by Resend from its own verified subdomain (`SENDING_FROM`); these
 * are Reply-To and contact addresses. Email from a firm to its own clients (invoices, client
 * updates, case update links) never uses them: replies go to the firm's own email.
 */
export const CONTACTS = {
  /** Service accounts and operator alerts (renewal guard, storage check, backups); DMARC reports. Never shown to firms. */
  admin: 'admin@gaskiya.ng',
  /** Help for firms: site footer, help pages, in-app help, terms, Reply-To on account emails. */
  support: 'support@gaskiya.ng',
  /** Sales and general: site footer, Enterprise, founding places. */
  hello: 'hello@gaskiya.ng',
  /** Gaskiya's own billing: Reply-To on subscription and storage-pack emails; the billing FAQ. */
  billing: 'billing@gaskiya.ng',
  /** The privacy policy: data requests and privacy questions. */
  privacy: 'privacy@gaskiya.ng',
  /** Reporting security issues: /.well-known/security.txt, the privacy page. */
  security: 'security@gaskiya.ng',
} as const;

/**
 * The default From: Resend's verified sending subdomain (mail.gaskiya.ng), apart from Zoho's
 * gaskiya.ng. EMAIL_FROM overrides it (staging sends from mail.staging.gaskiya.ng).
 */
export const SENDING_FROM = 'Gaskiya <notifications@mail.gaskiya.ng>';

/** security.txt's Expires (RFC 9116: at most a year ahead). Move it on before it passes. */
export const SECURITY_TXT_EXPIRES = '2027-12-30T00:00:00.000Z';
