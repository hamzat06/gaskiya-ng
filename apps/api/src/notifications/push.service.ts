import { Injectable, Logger } from '@nestjs/common';
import type { PushPayload } from '@gaskiya/shared';
import { generateRequestDetails } from 'web-push';
import { env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  type FinalStatus,
  type LogEntry,
  NotificationLogService,
  UNKNOWN_OUTCOME,
} from './notification-log.service.js';
import { revokePush } from './push-revoke.js';

/**
 * The browsers' push services. The API only ever sends to these, so a stored address can never
 * make the server call somewhere else (it would otherwise POST to any URL a browser gave it).
 */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/, // Chrome, Edge on Android, most Chromium browsers
  /^android\.googleapis\.com$/,
  /(^|\.)push\.services\.mozilla\.com$/, // Firefox
  /(^|\.)push\.apple\.com$/, // Safari (macOS, iPhone home-screen apps)
  /(^|\.)notify\.windows\.com$/, // Edge on Windows
];

export function allowedEndpoint(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  // Tests point at a local stand-in push service.
  if (env().NODE_ENV === 'test' && /^(127\.0\.0\.1|localhost)$/.test(url.hostname)) return true;
  return (
    url.protocol === 'https:' &&
    !url.port &&
    !url.username &&
    PUSH_HOSTS.some((h) => h.test(url.hostname))
  );
}

/** Push works once the three VAPID keys are set: the browser needs the public key to subscribe. */
export function pushAvailable(): boolean {
  const e = env();
  return !!e.WEB_PUSH_PUBLIC_KEY && !!e.WEB_PUSH_PRIVATE_KEY && !!e.WEB_PUSH_SUBJECT;
}

export interface SendPush {
  userId: string;
  firmId: string;
  /** Template name for the log: "push.hearings-tomorrow". */
  template: string;
  payload: PushPayload;
  /** Makes job sends idempotent per device. Omit for one-off sends (the test button). */
  dedupeKey?: string;
}

export interface SentPush {
  firmId: string;
  userId: string;
  subscriptionId: string;
  template: string;
  payload: PushPayload;
}

export interface PushResult {
  sent: number;
  /** Sends that may work on a retry (push service busy or down). */
  retryable: number;
}

type Device = { id: string; endpoint: string; p256dh: string; auth: string };

/**
 * The only way the API sends push (CLAUDE.md "Outside services sit behind one service each").
 * PUSH_DRIVER=log writes NotificationLog and the inspector and sends nothing; webpush sends.
 * The message is encrypted for the device, so the push service can't read it. The log and the
 * inspector never hold the message or the device's push address.
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  /** Messages handled by the log driver, newest last. Tests read them here. */
  readonly outbox: SentPush[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly log: NotificationLogService,
  ) {}

  protected get driver(): 'log' | 'webpush' {
    return env().PUSH_DRIVER;
  }

  /**
   * To every live device of this person for this firm. Live = not revoked, and its session is
   * still signed in to the firm (so per-firm sign-in also decides who gets push). Devices whose
   * session has ended are revoked here too.
   */
  async sendToMember(msg: SendPush): Promise<PushResult> {
    const result: PushResult = { sent: 0, retryable: 0 };
    for (const d of await this.liveDevices(msg.userId, msg.firmId)) {
      const entry: LogEntry = {
        channel: 'PUSH',
        firmId: msg.firmId,
        recipient: `device ${d.id}`,
        template: msg.template,
        driver: this.driver,
      };
      let claimedId: string | null = null;
      if (msg.dedupeKey) {
        claimedId = await this.log.claim(`${msg.dedupeKey}:${d.id}`, entry);
        if (!claimedId) continue;
      }
      const outcome = await this.attempt(d, msg);
      await this.log.finish(claimedId, entry, outcome);
      if (outcome.status === 'SENT' || outcome.status === 'LOGGED') result.sent++;
      if (outcome.retry) result.retryable++;
    }
    return result;
  }

  private async liveDevices(userId: string, firmId: string): Promise<Device[]> {
    // Devices through the firm-scoped client (callers run in the firm's scope: a request or
    // runAsFirm); session rows are auth plumbing, read unscoped with the firm and person named.
    const db = this.prisma.unscoped;
    const devices = await this.prisma.db.pushSubscription.findMany({
      where: { userId, firmId, revokedAt: null },
      select: { id: true, familyId: true, endpoint: true, p256dh: true, auth: true },
    });
    if (!devices.length) return [];
    const families = [...new Set(devices.map((d) => d.familyId))];
    const [signedIn, live] = await Promise.all([
      db.sessionFirm.findMany({
        where: { firmId, userId, familyId: { in: families } },
        select: { familyId: true },
      }),
      db.refreshToken.findMany({
        where: {
          familyId: { in: families },
          userId,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: { familyId: true },
        distinct: ['familyId'],
      }),
    ]);
    const ok = new Set(
      signedIn.map((s) => s.familyId).filter((f) => live.some((l) => l.familyId === f)),
    );
    const ended = families.filter((f) => !ok.has(f));
    for (const familyId of ended) await revokePush(db, { familyId, firmId, userId });
    return devices.filter((d) => ok.has(d.familyId));
  }

  private async attempt(
    d: Device,
    msg: SendPush,
  ): Promise<{
    status: FinalStatus;
    providerRef?: string | null;
    error?: string | null;
    retry?: boolean;
  }> {
    if (this.driver === 'log') {
      this.outbox.push({
        firmId: msg.firmId,
        userId: msg.userId,
        subscriptionId: d.id,
        template: msg.template,
        payload: msg.payload,
      });
      if (this.outbox.length > 200) this.outbox.shift();
      this.logger.log(
        env().NODE_ENV === 'development'
          ? `\n── PUSH (log driver) ──\nTo: device ${d.id}\n\n${msg.payload.title}\n${msg.payload.body}\n→ ${msg.payload.url}\n────────────────────────`
          : `PUSH ${msg.template} to device ${d.id} (log driver, not sent)`,
      );
      return { status: 'LOGGED' };
    }
    if (!pushAvailable()) return { status: 'SKIPPED', error: 'Push not available (keys not set)' };
    if (!allowedEndpoint(d.endpoint)) {
      await this.prisma.db.pushSubscription
        .deleteMany({ where: { id: d.id } })
        .catch(() => undefined);
      return { status: 'SKIPPED', error: 'Not a known push service; device removed' };
    }
    const e = env();
    const req = generateRequestDetails(
      { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } },
      JSON.stringify(msg.payload),
      {
        vapidDetails: {
          subject: e.WEB_PUSH_SUBJECT!,
          publicKey: e.WEB_PUSH_PUBLIC_KEY!,
          privateKey: e.WEB_PUSH_PRIVATE_KEY!,
        },
        TTL: 12 * 3600, // an offline phone still gets this morning's reminder, not tomorrow's
        urgency: 'high',
        topic: msg.payload.tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32),
      },
    );
    let res: Response;
    try {
      res = await fetch(req.endpoint, {
        method: req.method,
        headers: req.headers,
        body: req.body ? new Uint8Array(req.body) : null,
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      const timedOut = (err as Error).name === 'TimeoutError';
      this.logger.warn(`PUSH ${msg.template} to device ${d.id} failed: ${(err as Error).message}`);
      return timedOut
        ? { status: 'FAILED', error: `${UNKNOWN_OUTCOME}: no answer from the push service` }
        : { status: 'FAILED', error: (err as Error).message.slice(0, 300), retry: true };
    }
    if (res.ok) {
      await this.prisma.db.pushSubscription.updateMany({
        where: { id: d.id },
        data: { lastUsedAt: new Date() },
      });
      return { status: 'SENT', providerRef: res.headers.get('location')?.slice(-120) ?? null };
    }
    // Gone: the person unsubscribed, cleared site data, or the browser dropped it.
    if (res.status === 404 || res.status === 410) {
      await this.prisma.db.pushSubscription
        .deleteMany({ where: { id: d.id } })
        .catch(() => undefined);
      return { status: 'FAILED', error: `Gone (${res.status}); device removed` };
    }
    const retry = res.status === 429 || res.status >= 500;
    this.logger.warn(`PUSH ${msg.template} to device ${d.id}: push service said ${res.status}`);
    return { status: 'FAILED', error: `Push service said ${res.status}`, retry };
  }
}
