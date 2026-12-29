import type { EmailService } from '../../src/notifications/email.service.js';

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
