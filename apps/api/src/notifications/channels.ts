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
  if (termii && e.WHATSAPP_DRIVER === 'termii') out.push('WHATSAPP');
  return out;
}
