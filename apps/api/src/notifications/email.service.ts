import { Injectable, Logger } from '@nestjs/common';
import { env } from '../config/env.js';
import { devMailbox } from '../inspector/dev-mailbox.js';
import { InspectorService } from '../inspector/inspector.service.js';
import { Prisma } from '../../generated/prisma/client.js';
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

  /**
   * Sends one email. With a `dedupeKey`, the key is claimed in NotificationLog before sending, so
   * job retries and overlapping runs send it once; a key whose send FAILED can be claimed again.
   * Returns false when the key was already used.
   */
  async send({ to, email, firmId = null, dedupeKey }: SendEmail): Promise<boolean> {
    let claimedId: string | null = null;
    if (dedupeKey) {
      claimedId = await this.claim(dedupeKey, { firmId, to, template: email.template });
      if (!claimedId) return false;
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
            reply_to: env().EMAIL_REPLY_TO,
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

    const write = claimedId
      ? this.prisma.unscoped.notificationLog.update({
          where: { id: claimedId },
          data: { status, providerRef, error },
        })
      : this.prisma.unscoped.notificationLog.create({
          data: {
            firmId,
            channel: 'EMAIL',
            recipient: to,
            template: email.template,
            status,
            driver: this.driver,
            providerRef,
            error,
          },
        });
    await write.catch((e: Error) => this.logger.warn(`NotificationLog write failed: ${e.message}`));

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
    return true;
  }

  /** Claims a dedupe key: a new QUEUED row, or a FAILED one taken back. Null if already used. */
  private async claim(
    dedupeKey: string,
    p: { firmId: string | null; to: string; template: string },
  ): Promise<string | null> {
    try {
      const row = await this.prisma.unscoped.notificationLog.create({
        data: {
          firmId: p.firmId,
          channel: 'EMAIL',
          recipient: p.to,
          template: p.template,
          status: 'QUEUED',
          driver: this.driver,
          dedupeKey,
        },
        select: { id: true },
      });
      return row.id;
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') throw e;
      const retry = await this.prisma.unscoped.notificationLog.updateMany({
        where: { dedupeKey, status: 'FAILED' },
        data: { status: 'QUEUED', error: null },
      });
      if (!retry.count) return null;
      const row = await this.prisma.unscoped.notificationLog.findUnique({
        where: { dedupeKey },
        select: { id: true },
      });
      return row?.id ?? null;
    }
  }

  /** Fire and forget: the caller's response time never depends on the email provider. */
  sendInBackground(msg: SendEmail): void {
    void this.send(msg).catch((e: Error) => this.logger.error(`email send crashed: ${e.message}`));
  }
}
