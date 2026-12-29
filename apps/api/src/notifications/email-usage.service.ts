import { Injectable, Logger } from '@nestjs/common';
import {
  lagosDateKey,
  lagosInstant,
  type OpsEmailLevel,
  type OpsEmailToday,
} from '@gaskiya/shared';
import * as Sentry from '@sentry/nestjs';
import { env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';

/**
 * Only emails that really went to Resend use up its daily allowance (decided 28 Dec 2026): the
 * `log` driver sends nothing, so its LOGGED rows never count and local dev never shows the banner.
 */
export const COUNTED_EMAIL = ['SENT', 'DELIVERED'] as const;
export const COUNTED_EMAIL_DRIVER = 'resend';

export function emailLevel(sent: number, limit: number): OpsEmailLevel {
  if (sent >= limit * 0.9) return 'high';
  if (sent >= limit * 0.7) return 'warn';
  return 'ok';
}

/**
 * Today's emails (Lagos day) against EMAIL_DAILY_LIMIT (decided 28 Dec 2026). Shown in the
 * operator console; at 70 % and 90 % it alerts once a day each (Sentry and the log).
 * Sending is never stopped here (send priority and delayed retry: LATER.md).
 */
@Injectable()
export class EmailUsageService {
  private readonly logger = new Logger(EmailUsageService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async today(now = new Date()): Promise<OpsEmailToday> {
    const limit = env().EMAIL_DAILY_LIMIT;
    const sent = await this.prisma.unscoped.notificationLog.count({
      where: {
        channel: 'EMAIL',
        driver: COUNTED_EMAIL_DRIVER,
        status: { in: [...COUNTED_EMAIL] },
        createdAt: { gte: lagosInstant(lagosDateKey(now), '00:00') },
      },
    });
    return { sent, limit, level: emailLevel(sent, limit) };
  }

  /** After each send. Alerts once per level per Lagos day, across every API instance. */
  async check(now = new Date()): Promise<void> {
    const t = await this.today(now);
    if (t.level === 'ok') return;
    const pct = t.level === 'high' ? 90 : 70;
    const first = await this.redis.client.set(
      `email-usage:${lagosDateKey(now)}:${pct}`,
      '1',
      'EX',
      2 * 86400,
      'NX',
    );
    if (first !== 'OK') return;
    const message = `Emails today reached ${pct}% of the daily limit (${t.sent} of ${t.limit})`;
    this.logger.warn(message);
    Sentry.captureMessage(message, { level: pct === 90 ? 'error' : 'warning' });
  }
}
