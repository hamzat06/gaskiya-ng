import { Injectable, Logger } from '@nestjs/common';
import { env } from '../config/env.js';
import { devMailbox } from '../inspector/dev-mailbox.js';
import { InspectorService } from '../inspector/inspector.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { RenderedEmail } from './email.templates.js';

export interface SendEmail {
  to: string;
  email: RenderedEmail;
  firmId?: string | null;
  /** Makes job sends idempotent: a second send with the same key is skipped. */
  dedupeKey?: string;
}

export interface SentMessage {
  to: string;
  template: string;
  subject: string;
  text: string;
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
    private readonly prisma: PrismaService,
    private readonly inspector: InspectorService,
  ) {}

  async send({ to, email, firmId = null, dedupeKey }: SendEmail): Promise<void> {
    if (dedupeKey) {
      const seen = await this.prisma.unscoped.notificationLog.findUnique({ where: { dedupeKey } });
      if (seen) return;
    }

    let status: 'LOGGED' | 'SENT' | 'FAILED' = 'LOGGED';
    let providerRef: string | null = null;
    let error: string | null = null;

    if (this.driver === 'log') {
      this.outbox.push({ to, template: email.template, subject: email.subject, text: email.text });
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
            to: [to],
            subject: email.subject,
            text: email.text,
            html: email.html,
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

    await this.prisma.unscoped.notificationLog
      .create({
        data: {
          firmId,
          channel: 'EMAIL',
          recipient: to,
          template: email.template,
          status,
          driver: this.driver,
          providerRef,
          error,
          dedupeKey,
        },
      })
      .catch((e: Error) => this.logger.warn(`NotificationLog write failed: ${e.message}`));

    this.inspector.record({
      type: 'NOTIFICATION',
      summary: `EMAIL ${email.template} → ${to}`,
      status,
      firmId,
      content: {
        channel: 'EMAIL',
        template: email.template,
        recipient: to,
        driver: this.driver,
        status,
        providerRef,
        error,
      },
    });
  }

  /** Fire and forget: the caller's response time never depends on the email provider. */
  sendInBackground(msg: SendEmail): void {
    void this.send(msg).catch((e: Error) => this.logger.error(`email send crashed: ${e.message}`));
  }
}
