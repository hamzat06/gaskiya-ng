import { Injectable, Logger, Optional } from '@nestjs/common';
import { env } from '../config/env.js';
import { devMailbox } from '../inspector/dev-mailbox.js';
import { EmailUsageService } from './email-usage.service.js';
import type { RenderedEmail } from './email.templates.js';
import {
  type FinalStatus,
  type LogEntry,
  NotificationLogService,
} from './notification-log.service.js';

export interface SendEmail {
  to: string;
  email: RenderedEmail;
  firmId?: string | null;
  /** Makes job sends idempotent: a second send with the same key is skipped. */
  dedupeKey?: string;
  /** Files sent with the email (an invoice PDF). Never logged or stored. */
  attachments?: { filename: string; content: Buffer }[];
}

export interface SentMessage {
  to: string;
  template: string;
  subject: string;
  text: string;
  /** Where replies go (the email's own Reply-To, else EMAIL_REPLY_TO), for tests. */
  replyTo: string;
  /** Attachment file names, for tests. */
  attachments?: string[];
}

/**
 * The only way the API sends email (CLAUDE.md "Outside services"). Driver from EMAIL_DRIVER:
 * - log: writes to the console and NotificationLog, sends nothing (local dev and tests).
 * - resend: sends through Resend's HTTP API.
 * NotificationLog and the inspector get template, recipient, driver and status. Never the body,
 * which can hold codes.
 */
@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly driver = env().EMAIL_DRIVER;
  /** Messages sent by the log driver, newest last. Tests read codes from here. */
  readonly outbox: SentMessage[] = [];

  constructor(
    private readonly log: NotificationLogService,
    @Optional() private readonly usage?: EmailUsageService,
  ) {}

  /**
   * Sends one email. With a `dedupeKey`, the key is claimed in NotificationLog before sending, so
   * job retries and overlapping runs send it once; a key whose send FAILED can be claimed again.
   * Returns false when the key was already used.
   */
  async send({ to, email, firmId = null, dedupeKey, attachments }: SendEmail): Promise<boolean> {
    const entry: LogEntry = {
      channel: 'EMAIL',
      firmId,
      recipient: to,
      template: email.template,
      driver: this.driver,
    };
    let claimedId: string | null = null;
    if (dedupeKey) {
      claimedId = await this.log.claim(dedupeKey, entry);
      if (!claimedId) return false;
    }

    let status: FinalStatus = 'LOGGED';
    let providerRef: string | null = null;
    let error: string | null = null;

    if (this.driver === 'log') {
      this.outbox.push({
        to,
        replyTo: email.replyTo ?? env().EMAIL_REPLY_TO,
        template: email.template,
        subject: email.subject,
        text: email.text,
        attachments: attachments?.map((a) => a.filename),
      });
      if (this.outbox.length > 200) this.outbox.shift();
      // Local development only: the inspector's Mail tab (in memory, never stored).
      devMailbox.add({ to, template: email.template, subject: email.subject, text: email.text });
      if (env().NODE_ENV === 'development') {
        // Local dev only: this is how you see codes without a real inbox.
        this.logger.log(
          `\n── email (log driver) ──\nTo: ${to}\nSubject: ${email.subject}\n\n${email.text}\n────────────────────────`,
        );
      } else {
        this.logger.log(`email ${email.template} to ${to} (log driver, not sent)`);
      }
    } else {
      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env().RESEND_API_KEY}`,
            'Content-Type': 'application/json',
            ...(dedupeKey ? { 'Idempotency-Key': dedupeKey } : {}),
          },
          body: JSON.stringify({
            from: env().EMAIL_FROM,
            reply_to: email.replyTo ?? env().EMAIL_REPLY_TO,
            to: [to],
            subject: email.subject,
            text: email.text,
            html: email.html,
            ...(attachments?.length
              ? {
                  attachments: attachments.map((a) => ({
                    filename: a.filename,
                    content: a.content.toString('base64'),
                  })),
                }
              : {}),
          }),
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) throw new Error(`Resend ${res.status}`);
        providerRef = ((await res.json()) as { id?: string }).id ?? null;
        status = 'SENT';
      } catch (e) {
        status = 'FAILED';
        error = (e as Error).message.slice(0, 300);
        this.logger.warn(`email ${email.template} failed: ${error}`);
      }
    }

    await this.log.finish(claimedId, entry, { status, providerRef, error });
    if (status !== 'FAILED') void this.usage?.check().catch(() => undefined);
    return true;
  }

  /** Fire and forget: the caller's response time never depends on the email provider. */
  sendInBackground(msg: SendEmail): void {
    void this.send(msg).catch((e: Error) => this.logger.error(`email send crashed: ${e.message}`));
  }
}
