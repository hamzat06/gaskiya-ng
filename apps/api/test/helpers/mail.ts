import { CONTACTS } from '@gaskiya/shared';
import { expect } from 'vitest';
import { env } from '../../src/config/env.js';
import type { EmailService } from '../../src/notifications/email.service.js';
import { unscoped } from './db.js';

type Sent = EmailService['outbox'][number];

/**
 * The newest email to `to` with `template`, waiting for it to arrive (emails are sent after the
 * response). Polls every 5 ms for up to 3 seconds instead of sleeping a fixed time, so a test
 * goes on as soon as the email is there. For "nothing was sent" checks keep a fixed wait: an
 * email that never comes can only be shown by waiting.
 */
export async function waitForEmail(
  email: Pick<EmailService, 'outbox'>,
  to: string,
  template: string,
): Promise<Sent | undefined> {
  const find = () =>
    [...email.outbox].reverse().find((m) => m.to === to && m.template === template);
  for (let waited = 0; waited < 3000; waited += 5) {
    const m = find();
    if (m) return m;
    await new Promise((r) => setTimeout(r, 5));
  }
  return find();
}

/**
 * Firm-to-client email (decided 30 Dec 2026): replies go to the firm's own email from its
 * settings, so a client reaches their lawyers, never one of Gaskiya's addresses. `mail.to` is the
 * client's address; the firm is found from it.
 */
export async function expectRepliesToFirm(mail: Sent | undefined): Promise<void> {
  expect(mail, 'the email was sent').toBeDefined();
  const client = await unscoped.client.findFirstOrThrow({
    where: { email: mail!.to },
    select: { firm: { select: { email: true } } },
  });
  expect(mail!.replyTo).toBe(client.firm.email);
  for (const ours of [...Object.values(CONTACTS), env().EMAIL_REPLY_TO])
    expect(mail!.replyTo).not.toContain(ours);
}
