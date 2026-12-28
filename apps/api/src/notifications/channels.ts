import type { NotificationChannel } from '@gaskiya/shared';
import { env } from '../config/env.js';

/**
 * CLAUDE.md "Notification channels": email always; SMS or WhatsApp only when its driver is
 * `termii` and both Termii keys are set. Adding the keys and switching the driver turns a channel
 * on with no code change.
 */
export function availableChannels(): NotificationChannel[] {
  const e = env();
  const termii = !!e.TERMII_API_KEY && !!e.TERMII_SENDER_ID;
  const out: NotificationChannel[] = ['EMAIL'];
  if (termii && e.SMS_DRIVER === 'termii') out.push('SMS');
  // WhatsApp also needs Meta's approval of the hearing-reminder template (SPEC: until then the
  // channel stays off and email plus SMS run).
  if (termii && e.WHATSAPP_DRIVER === 'termii' && e.TERMII_WHATSAPP_TEMPLATE_HEARING_REMINDER)
    out.push('WHATSAPP');
  return out;
}

/**
 * A person's chosen channels as stored. PUSH is a log-only value (push is on per device, not
 * chosen here), so it never counts as a choice.
 */
export function chosenChannels(stored: readonly string[]): NotificationChannel[] {
  return stored.filter(
    (c): c is NotificationChannel => c === 'EMAIL' || c === 'SMS' || c === 'WHATSAPP',
  );
}
