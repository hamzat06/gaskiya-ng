import { Injectable, Logger } from '@nestjs/common';
import { formatBytes, lagosDateKey, startOfWeek, storageLimit } from '@gaskiya/shared';
import { runAsFirm } from '../common/context/request-context.js';
import { firmUrl } from '../common/urls.js';
import { storageReminderTemplate } from '../notifications/email.templates.js';
import { EmailService } from '../notifications/email.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { storageUsedByFirm } from './storage-usage.js';

/** Weekly reminders go to firms at this share of their storage or more. */
export const STORAGE_REMIND_PERCENT = 95;

/** Storage jobs across firms (SPEC "Documents", storage). Each is idempotent. */
@Injectable()
export class StorageJobsService {
  private readonly logger = new Logger(StorageJobsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
  ) {}

  /**
   * Monday 09:00 Lagos: every firm still at 95% or more is reminded (its active Admins), once a
   * week. Expired and closed firms are skipped (nobody can upload there anyway).
   */
  async remindFull(now = new Date()): Promise<{ firms: number }> {
    // Unscoped on purpose: a system job across firms; ids, plans and statuses only.
    const firms = await this.prisma.unscoped.firm.findMany({
      where: { purgedAt: null, closedAt: null, subscriptionStatus: { not: 'EXPIRED' } },
      select: { id: true, slug: true, name: true, plan: true, subscriptionStatus: true },
    });
    const used = await storageUsedByFirm(
      this.prisma.unscoped,
      firms.map((f) => f.id),
    );
    const week = startOfWeek(lagosDateKey(now));
    let reminded = 0;
    for (const f of firms) {
      const limit = storageLimit(f.plan, f.subscriptionStatus);
      const bytes = used.get(f.id) ?? 0;
      if (limit === null || bytes < (limit * STORAGE_REMIND_PERCENT) / 100) continue;
      const percent = Math.min(100, Math.floor((bytes / limit) * 100));
      const sent = await runAsFirm({ id: f.id, slug: f.slug }, () =>
        this.toAdmins(f.id, (a) => ({
          to: a.email,
          firmId: f.id,
          dedupeKey: `storage-reminder:${f.id}:${week}:${a.userId}`,
          email: storageReminderTemplate({
            name: a.fullName,
            firmName: f.name,
            percent,
            used: formatBytes(bytes),
            limit: formatBytes(limit),
            trashUrl: firmUrl(f.slug, '/trash'),
            storageUrl: firmUrl(f.slug, '/settings/storage'),
            billingUrl: firmUrl(f.slug, '/settings/billing'),
          }),
        })),
      );
      if (sent) reminded++;
    }
    if (reminded)
      this.logger.log(`storage reminders: ${reminded} firm(s) at ${STORAGE_REMIND_PERCENT}%+`);
    return { firms: reminded };
  }

  /** Emails every active, verified Admin of the current firm. Returns how many were sent. */
  async toAdmins(
    firmId: string,
    make: (a: {
      userId: string;
      email: string;
      fullName: string;
    }) => Parameters<EmailService['send']>[0],
  ): Promise<number> {
    const admins = await this.prisma.db.membership.findMany({
      where: {
        status: 'ACTIVE',
        role: 'ADMIN',
        user: { status: 'ACTIVE', emailVerifiedAt: { not: null } },
      },
      select: { userId: true, user: { select: { email: true, fullName: true } } },
    });
    let sent = 0;
    for (const a of admins) {
      if (!a.user.email) continue;
      try {
        if (
          await this.email.send(
            make({ userId: a.userId, email: a.user.email, fullName: a.user.fullName }),
          )
        )
          sent++;
      } catch (e) {
        this.logger.error(`storage email for firm ${firmId} failed: ${(e as Error).message}`);
        throw e; // the job retries; the dedupe key stops a second copy to those already sent
      }
    }
    return sent;
  }
}
