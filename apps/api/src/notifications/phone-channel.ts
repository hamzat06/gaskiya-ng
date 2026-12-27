import { Logger } from '@nestjs/common';
import type { NotificationChannel } from '@gaskiya/shared';
import { env } from '../config/env.js';
import { availableChannels } from './channels.js';
import {
  type FinalStatus,
  type LogEntry,
  type NotificationLogService,
  UNKNOWN_OUTCOME,
} from './notification-log.service.js';
import type { PhoneMessage } from './phone-messages.js';
import { TermiiError } from './termii.client.js';

/** Thrown by a channel that can't send this message yet (e.g. no approved template): SKIPPED. */
export class SkipSend extends Error {}

export interface SendPhone {
  /** E.164 (+234…). */
  to: string;
  message: PhoneMessage;
  firmId?: string | null;
  /** Makes job sends idempotent: a second send with the same key is skipped. */
  dedupeKey?: string;
}

export interface SentPhoneMessage {
  channel: NotificationChannel;
  to: string;
  template: string;
  text: string;
}

/**
 * SMS and WhatsApp share this (CLAUDE.md "Notification channels"). Driver from SMS_DRIVER /
 * WHATSAPP_DRIVER:
 * - log: console (text only in local dev) and NotificationLog; sends nothing.
 * - termii: sends, but only while the channel is available (driver termii and both Termii keys
 *   set). Otherwise it's logged as SKIPPED: no error, nothing sent.
 * On staging only numbers in SMS_ALLOWED_NUMBERS are sent to; others are SKIPPED and logged.
 */
export abstract class PhoneChannelService {
  protected abstract readonly channel: Exclude<NotificationChannel, 'EMAIL'>;
  protected abstract get driver(): 'log' | 'termii';
  protected abstract deliver(msg: SendPhone): Promise<string | null>;
  private readonly logger = new Logger(this.constructor.name);
  /** Messages handled by the log driver, newest last. Tests read them here. */
  readonly outbox: SentPhoneMessage[] = [];

  constructor(protected readonly log: NotificationLogService) {}

  /** Returns false when the dedupe key was already used (nothing done). */
  async send(msg: SendPhone): Promise<boolean> {
    const { to, message, firmId = null, dedupeKey } = msg;
    const entry: LogEntry = {
      channel: this.channel,
      firmId,
      recipient: to,
      template: message.template,
      driver: this.driver,
    };
    let claimedId: string | null = null;
    if (dedupeKey) {
      claimedId = await this.log.claim(dedupeKey, entry);
      if (!claimedId) return false;
    }
    await this.log.finish(claimedId, entry, await this.attempt(msg));
    return true;
  }

  private async attempt(
    msg: SendPhone,
  ): Promise<{ status: FinalStatus; providerRef?: string | null; error?: string | null }> {
    const { to, message } = msg;
    if (!/^\+[1-9]\d{6,14}$/.test(to)) return { status: 'SKIPPED', error: 'Not an E.164 number' };

    if (this.driver === 'log') {
      this.outbox.push({
        channel: this.channel,
        to,
        template: message.template,
        text: message.text,
      });
      if (this.outbox.length > 200) this.outbox.shift();
      this.logger.log(
        env().NODE_ENV === 'development'
          ? `\n── ${this.channel} (log driver) ──\nTo: ${to}\n\n${message.text}\n────────────────────────`
          : `${this.channel} ${message.template} to ${to} (log driver, not sent)`,
      );
      return { status: 'LOGGED' };
    }

    if (!availableChannels().includes(this.channel)) {
      return { status: 'SKIPPED', error: 'Channel not available (Termii keys not set)' };
    }
    if (env().NODE_ENV === 'staging' && !allowedOnStaging(to)) {
      this.logger.log(`${this.channel} to ${to} blocked: not in SMS_ALLOWED_NUMBERS`);
      return { status: 'SKIPPED', error: 'Blocked on staging: not in SMS_ALLOWED_NUMBERS' };
    }
    try {
      return { status: 'SENT', providerRef: await this.deliver(msg) };
    } catch (e) {
      const err = e as Error;
      if (err instanceof SkipSend) return { status: 'SKIPPED', error: err.message };
      const error =
        err instanceof TermiiError && err.uncertain
          ? `${UNKNOWN_OUTCOME}: ${err.message}`
          : err.message.slice(0, 300);
      this.logger.warn(`${this.channel} ${message.template} failed: ${error}`);
      return { status: 'FAILED', error };
    }
  }

  /** Fire and forget: the caller's response time never depends on Termii. */
  sendInBackground(msg: SendPhone): void {
    void this.send(msg).catch((e: Error) =>
      this.logger.error(`${this.channel} send crashed: ${e.message}`),
    );
  }
}

function allowedOnStaging(to: string): boolean {
  return env()
    .SMS_ALLOWED_NUMBERS.split(',')
    .map((n) => n.trim())
    .includes(to);
}
