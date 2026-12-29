import { env } from '../config/env.js';
import { Injectable, Logger } from '@nestjs/common';
import { lagosDateKey } from '@gaskiya/shared';
import { runAsFirm } from '../common/context/request-context.js';
import { firmUrl } from '../common/urls.js';
import { EmailService } from '../notifications/email.service.js';
import { welcomeTipTemplate } from '../notifications/email.templates.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Days after sign-up (Lagos calendar days) that get a tip, while the firm is on its trial. */
export const WELCOME_DAYS = [1, 3, 7] as const;
export type WelcomeDay = (typeof WELCOME_DAYS)[number];

const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/**
 * Trial welcome emails (LATER "Help and first-run guidance"): one tip on day 1, 3 and 7, to each
 * Admin of a firm still on its trial. Run by the daily billing job. A missed run catches up the
 * next day only, so nobody gets a stale day-1 tip on day 7. Dedupe keys make reruns harmless.
 */
@Injectable()
export class WelcomeEmailsService {
  private readonly logger = new Logger(WelcomeEmailsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
  ) {}

  async sendDue(now = new Date()): Promise<{ sent: number }> {
    const today = lagosDateKey(now);
    // Unscoped on purpose: the job walks every trial firm, then acts as each one.
    const firms = await this.prisma.unscoped.firm.findMany({
      where: {
        subscriptionStatus: 'TRIAL',
        closedAt: null,
        createdAt: { gte: new Date(now.getTime() - 9 * DAY_MS) },
      },
      select: {
        id: true,
        slug: true,
        name: true,
        signupType: true,
        trialEndsAt: true,
        createdAt: true,
      },
    });
    let sent = 0;
    for (const f of firms) {
      const age = daysBetween(lagosDateKey(f.createdAt), today);
      const day = WELCOME_DAYS.find((d) => age === d || age === d + 1);
      if (!day) continue;
      const daysLeft = Math.max(0, daysBetween(today, lagosDateKey(f.trialEndsAt)));
      sent += await runAsFirm({ id: f.id }, () => this.sendTo(f, day, daysLeft));
    }
    return { sent };
  }

  private async sendTo(
    f: { id: string; slug: string; name: string; signupType: 'FIRM' | 'SOLO' },
    day: WelcomeDay,
    daysLeft: number,
  ): Promise<number> {
    const admins = await this.prisma.db.membership.findMany({
      where: {
        status: 'ACTIVE',
        role: 'ADMIN',
        user: { status: 'ACTIVE', emailVerifiedAt: { not: null } },
      },
      select: { userId: true, user: { select: { email: true, fullName: true } } },
    });
    let n = 0;
    for (const a of admins) {
      if (!a.user.email) continue;
      const ok = await this.email
        .send({
          to: a.user.email,
          firmId: f.id,
          dedupeKey: `welcome:${day}:${f.id}:${a.userId}`,
          email: welcomeTipTemplate({
            day,
            name: a.user.fullName,
            firmName: f.name,
            team: f.signupType === 'FIRM',
            daysLeft,
            url: (path: string) => firmUrl(f.slug, path),
            paymentsOpen: env().PAYMENTS_DRIVER !== 'off',
          }),
        })
        .catch((e: Error) => {
          this.logger.error(`welcome email failed: ${e.message}`);
          return false;
        });
      if (ok) n++;
    }
    return n;
  }
}
