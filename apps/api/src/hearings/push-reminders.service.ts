import { Injectable, Logger } from '@nestjs/common';
import { addDays, DEFAULT_TIMING, lagosDateKey } from '@gaskiya/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import { runAsFirm } from '../common/context/request-context.js';
import { hearingsPush } from '../notifications/push-messages.js';
import { PushService } from '../notifications/push.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { dateValue } from './hearing-view.js';

export const PUSH_EVENING_JOB = 'push-evening';
export const PUSH_MORNING_JOB = 'push-morning';

/** Thrown so BullMQ retries; sends that worked are skipped on the retry (dedupe keys). */
export class PushRetry extends Error {}

/**
 * Hearing reminders by push (decided 28 Dec 2026), on top of email:
 * - 18:00 Lagos: one push about tomorrow's hearings, for people with "the day before".
 * - 07:00 Lagos: one push about today's, for people with "the morning of".
 * Only hearings on the person's own (assigned) cases, Admins included. Only to devices whose
 * session is signed in to the firm. Idempotent per person, day and device.
 */
@Injectable()
export class PushRemindersService {
  private readonly logger = new Logger(PushRemindersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly push: PushService,
  ) {}

  async evening(now = new Date()): Promise<number> {
    await this.sweep(now);
    return this.run(
      'tomorrow',
      addDays(lagosDateKey(now), 1),
      'DAY_BEFORE',
      'push.hearings-tomorrow',
    );
  }

  morning(now = new Date()): Promise<number> {
    return this.run('today', lagosDateKey(now), 'MORNING_OF', 'push.hearings-today');
  }

  /**
   * Once a day, before the evening push: revokes devices whose session has run out without a
   * log out (refresh tokens expire), and deletes devices revoked more than 30 days ago.
   * Unscoped: a system job across firms.
   */
  async sweep(now = new Date()): Promise<void> {
    const db = this.prisma.unscoped;
    const devices = await db.pushSubscription.findMany({
      where: { revokedAt: null },
      select: { familyId: true },
      distinct: ['familyId'],
    });
    const families = devices.map((d) => d.familyId);
    const live = await db.refreshToken.findMany({
      where: { familyId: { in: families }, revokedAt: null, expiresAt: { gt: now } },
      select: { familyId: true },
      distinct: ['familyId'],
    });
    const ended = families.filter((f) => !live.some((l) => l.familyId === f));
    if (ended.length)
      await db.pushSubscription.updateMany({
        where: { familyId: { in: ended }, revokedAt: null },
        data: { revokedAt: now },
      });
    await db.pushSubscription.deleteMany({
      where: { revokedAt: { lt: new Date(now.getTime() - 30 * 86_400_000) } },
    });
  }

  private async run(
    day: 'today' | 'tomorrow',
    date: string,
    timing: 'DAY_BEFORE' | 'MORNING_OF',
    template: string,
  ): Promise<number> {
    const due = {
      date: dateValue(date),
      cancelledAt: null,
      outcomeRecordedAt: null,
      case: { deletedAt: null },
    } satisfies Prisma.HearingWhereInput;
    // Firms with such hearings and at least one live device. Unscoped: a system job across firms.
    const firms = await this.prisma.unscoped.hearing.findMany({
      where: {
        ...due,
        firm: {
          subscriptionStatus: { not: 'EXPIRED' },
          closedAt: null,
          pushSubscriptions: { some: { revokedAt: null } },
        },
      },
      distinct: ['firmId'],
      select: { firmId: true },
    });
    let sent = 0;
    let retryable = 0;
    for (const { firmId } of firms) {
      await runAsFirm({ id: firmId }, async () => {
        const hearings = await this.prisma.db.hearing.findMany({
          where: due,
          select: {
            caseId: true,
            time: true,
            case: {
              select: {
                title: true,
                court: { select: { name: true } },
                assignments: { select: { membershipId: true } },
              },
            },
          },
        });
        // People with a live device for this firm (the device decides who's reachable by push).
        const withDevices = await this.prisma.db.pushSubscription.findMany({
          where: { revokedAt: null },
          select: { userId: true },
          distinct: ['userId'],
        });
        const members = await this.prisma.db.membership.findMany({
          where: {
            status: 'ACTIVE',
            userId: { in: withDevices.map((d) => d.userId) },
            user: { status: 'ACTIVE', emailVerifiedAt: { not: null } },
          },
          select: {
            id: true,
            role: true,
            userId: true,
            notificationPreference: { select: { timing: true, showCaseNames: true } },
          },
        });
        for (const m of members) {
          const timings = m.notificationPreference?.timing ?? DEFAULT_TIMING;
          if (!timings.includes(timing)) continue;
          const mine = hearings.filter((h) =>
            h.case.assignments.some((a) => a.membershipId === m.id),
          );
          if (!mine.length) continue;
          const r = await this.push.sendToMember({
            userId: m.userId,
            firmId,
            template,
            dedupeKey: `${template}:${date}:${m.id}`,
            payload: hearingsPush({
              day,
              date,
              isAdmin: m.role === 'ADMIN',
              showCaseNames: m.notificationPreference?.showCaseNames ?? false,
              hearings: mine.map((h) => ({
                caseId: h.caseId,
                caseTitle: h.case.title,
                time: h.time,
                court: h.case.court?.name ?? null,
              })),
            }),
          });
          sent += r.sent;
          retryable += r.retryable;
        }
      });
    }
    if (sent) this.logger.log(`${template}: ${sent} sent`);
    if (retryable) throw new PushRetry(`${template}: ${retryable} to retry`);
    return sent;
  }
}
