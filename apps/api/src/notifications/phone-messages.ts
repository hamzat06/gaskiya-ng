import type { Env } from '../config/env.js';

/**
 * A text for SMS and WhatsApp. `text` is the SMS (and what the log driver shows); `whatsapp`
 * names the env var holding the approved template ID and the values for its placeholders.
 */
export interface PhoneMessage {
  template: string;
  text: string;
  whatsapp: {
    templateEnv: keyof Env & `TERMII_WHATSAPP_TEMPLATE_${string}`;
    data: Record<string, string>;
  };
}

/**
 * Hearing reminder. Kept short: one SMS page is 160 characters. No suit number or court, which
 * the email and the app show; the case title is the firm's own label for the matter.
 * WhatsApp template to submit to Meta (via Termii), placeholders in this order:
 * "Gaskiya: {{1}} hearing {{2}}. {{3}}. Details: {{4}}"
 */
export function hearingReminderMessage(p: {
  caseTitle: string;
  when: string;
  purpose: string;
  link: string;
}): PhoneMessage {
  const title = p.caseTitle.length > 40 ? `${p.caseTitle.slice(0, 39)}…` : p.caseTitle;
  return {
    template: 'hearing.reminder',
    text: `Gaskiya: ${title} hearing ${p.when}. ${p.purpose}. Details: ${p.link}`,
    whatsapp: {
      templateEnv: 'TERMII_WHATSAPP_TEMPLATE_HEARING_REMINDER',
      data: { '1': title, '2': p.when, '3': p.purpose, '4': p.link },
    },
  };
}
