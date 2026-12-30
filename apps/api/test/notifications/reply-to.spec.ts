// Who replies reach (decided 30 Dec 2026; CLAUDE.md "Email addresses"): account emails → support@
// (EMAIL_REPLY_TO), Gaskiya's own billing emails → billing@, operator alerts → admin@. Email a firm
// sends its clients replies to the firm (test/helpers/mail.ts expectRepliesToFirm, in the invoice,
// client-update and case-link specs).
import { CONTACTS, SENDING_FROM } from '@gaskiya/shared';
import { describe, expect, it } from 'vitest';
import { env } from '../../src/config/env.js';
import {
  BILLING_REPLY_TO,
  inviteTemplate,
  operatorAlertTemplate,
  paymentFailedTemplate,
  storagePackBoughtTemplate,
  subscriptionEndedTemplate,
  verifyEmailTemplate,
} from '../../src/notifications/email.templates.js';

describe('Reply-To and From', () => {
  it('sends from Resend’s subdomain; account emails reply to support@', () => {
    expect(env().EMAIL_FROM).toBe(SENDING_FROM);
    expect(SENDING_FROM).toMatch(/@mail\.gaskiya\.ng>$/);
    expect(env().EMAIL_REPLY_TO).toBe(`Gaskiya Support <${CONTACTS.support}>`);
    for (const m of [
      verifyEmailTemplate('Ada Obi', '123456'),
      inviteTemplate({
        firmName: 'Okafor & Co',
        inviterName: 'Ada Obi',
        roleLabel: 'Lawyer',
        link: 'https://gaskiya.ng/invite#x',
        expiresOn: 'Tue 14 Jan 2027',
        existingAccount: false,
      }),
    ]) {
      expect(m.replyTo).toBeUndefined(); // EMAIL_REPLY_TO
      expect(m.html).toContain(CONTACTS.support);
    }
  });

  it('Gaskiya’s billing emails reply to billing@, and their footer says so', () => {
    expect(BILLING_REPLY_TO).toContain(CONTACTS.billing);
    for (const m of [
      paymentFailedTemplate({ firmName: 'Okafor & Co', graceUntil: 'Tue 14 Jan 2027', link: 'x' }),
      subscriptionEndedTemplate({ firmName: 'Okafor & Co', trial: true, link: 'x' }),
      storagePackBoughtTemplate({
        name: 'Ada Obi',
        firmName: 'Okafor & Co',
        pack: '+25 GB',
        price: '₦5,000 a month',
        renewsOn: 'Tue 14 Jan 2027',
        byName: 'Ada Obi',
        storageUrl: 'x',
      }),
    ]) {
      expect(m.replyTo).toBe(BILLING_REPLY_TO);
      expect(m.html).toContain(`mailto:${CONTACTS.billing}`);
      expect(m.html).not.toContain(`mailto:${CONTACTS.support}`);
    }
  });

  it('an operator alert names no firm and points at Sentry and the console', () => {
    const m = operatorAlertTemplate({ subject: 'Nightly backup failed', lines: ['Failed.'] });
    expect(m.subject).toBe('[Gaskiya alert] Nightly backup failed');
    expect(m.text).toContain('operator console');
  });
});
