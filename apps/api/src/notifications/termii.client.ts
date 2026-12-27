import { Injectable } from '@nestjs/common';
import { env } from '../config/env.js';

/** A Termii call that failed. `uncertain`: no answer came back, so it may have been sent. */
export class TermiiError extends Error {
  constructor(
    message: string,
    readonly uncertain = false,
  ) {
    super(message);
  }
}

interface TermiiOk {
  code?: string;
  message_id?: string;
  message_id_str?: string;
  message?: string;
}

/**
 * The only code that talks to Termii (CLAUDE.md "Outside services"). Endpoints from Termii's
 * developer docs (read 27 Dec 2026): each account has its own base URL; the API key goes in the
 * JSON body; numbers are international format without "+". Termii has no idempotency key, so
 * NotificationLog's dedupe key is what stops a second send.
 */
@Injectable()
export class TermiiClient {
  /** POST {base}/api/sms/send. `dnd` route: reminders are transactional, so they reach DND lines. */
  sendSms(to: string, text: string): Promise<string | null> {
    return this.post('/api/sms/send', {
      to: termiiNumber(to),
      from: env().TERMII_SENDER_ID,
      sms: text,
      type: 'plain',
      channel: 'dnd',
    });
  }

  /**
   * POST {base}/api/send/template. Business-initiated WhatsApp must use an approved template;
   * `data` fills its placeholders.
   */
  sendWhatsAppTemplate(
    to: string,
    templateId: string,
    data: Record<string, string>,
  ): Promise<string | null> {
    return this.post('/api/send/template', {
      phone_number: termiiNumber(to),
      device_id: env().TERMII_WHATSAPP_DEVICE_ID,
      template_id: templateId,
      data,
    });
  }

  /** Returns Termii's message id. */
  private async post(path: string, body: Record<string, unknown>): Promise<string | null> {
    const { TERMII_BASE_URL, TERMII_API_KEY } = env();
    if (!TERMII_BASE_URL || !TERMII_API_KEY) throw new TermiiError('Termii is not set up');
    let res: Response;
    try {
      res = await fetch(new URL(path, TERMII_BASE_URL), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, api_key: TERMII_API_KEY }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      // Timed out or the connection dropped: Termii may still have sent it.
      throw new TermiiError(`Termii unreachable: ${(e as Error).name}`, true);
    }
    const json = (await res.json().catch(() => ({}))) as TermiiOk;
    if (!res.ok || (json.code && json.code !== 'ok')) {
      // Termii's error text ("Insufficient balance", "Invalid Sender Id"…) never holds the message.
      const why = typeof json.message === 'string' ? json.message.slice(0, 120) : '';
      throw new TermiiError(`Termii ${res.status}${why ? `: ${why}` : ''}`);
    }
    return json.message_id_str ?? json.message_id ?? null;
  }
}

/** "+2348031234567" → "2348031234567" (Termii's documented format). */
export const termiiNumber = (e164: string) => e164.replace(/^\+/, '');
