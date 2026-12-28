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

/**
 * Client update (decided 28 Dec 2026), the same words by email, SMS and WhatsApp:
 * "{Firm}: Your matter {case} is next in {court} on {date} for {purpose}."
 * Never note text or adjournment reasons. WhatsApp template to submit, placeholders in order:
 * "{{1}}: Your matter {{2}} is next in {{3}} on {{4}} for {{5}}."
 */
export function clientUpdateText(p: {
  firmName: string;
  caseTitle: string;
  court: string | null;
  when: string;
  purpose: string;
}): string {
  return `${p.firmName}: Your matter ${p.caseTitle} is next in ${p.court ?? 'court'} on ${p.when} for ${p.purpose}.`;
}

export function clientUpdateMessage(p: Parameters<typeof clientUpdateText>[0]): PhoneMessage {
  return {
    template: 'client.hearing-update',
    text: clientUpdateText(p),
    whatsapp: {
      templateEnv: 'TERMII_WHATSAPP_TEMPLATE_CLIENT_UPDATE',
      data: {
        '1': p.firmName,
        '2': p.caseTitle,
        '3': p.court ?? 'court',
        '4': p.when,
        '5': p.purpose,
      },
    },
  };
}
