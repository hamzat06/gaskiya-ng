import { Injectable, Logger } from '@nestjs/common';
import {
  DEFAULT_CHANNELS,
  DEFAULT_TIMING,
  formatDateKey,
  formatTime,
  HEARING_PURPOSE_LABEL,
  lagosDateKey,
  type NotificationChannel,
} from '@gaskiya/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import { runAsFirm } from '../common/context/request-context.js';
import { firmUrl } from '../common/urls.js';
import {
  dailyDigestTemplate,
  type HearingLine,
  hearingReminderTemplate,
} from '../notifications/email.templates.js';
import { availableChannels, chosenChannels } from '../notifications/channels.js';
import { EmailService } from '../notifications/email.service.js';
import { hearingReminderMessage } from '../notifications/phone-messages.js';
import { SmsService } from '../notifications/sms.service.js';
import { WhatsAppService } from '../notifications/whatsapp.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { dateKey, dateValue } from './hearing-view.js';

const DAY_MS = 86_400_000;

/** Firms whose access has ended get no reminders. */
// CANCELLED firms keep full access until their paid period ends, reminders included.
/** Firms that still get reminders and digests: plan not ended, and not closed. */
const liveFirm = {
  subscriptionStatus: { not: 'EXPIRED' },
  closedAt: null,
} satisfies Prisma.FirmWhereInput;

/** Someone who can receive firm email: active in the firm, account open, email confirmed. */
const reachable = {
  status: 'ACTIVE',
  user: { status: 'ACTIVE', emailVerifiedAt: { not: null } },
} satisfies Prisma.MembershipWhereInput;

const recipientSelect = {
  id: true,
  role: true,
  user: { select: { email: true, fullName: true, phone: true } },
  notificationPreference: { select: { channels: true, timing: true } },
} satisfies Prisma.MembershipSelect;

const lineSelect = {
  id: true,
  caseId: true,
  date: true,
  time: true,
  startsAt: true,
  purpose: true,
  purposeDetail: true,
  outcomeRecordedAt: true,
  case: {
    select: {
      title: true,
      suitNumber: true,
      court: { select: { name: true } },
      assignments: {
        where: { membership: reachable },
        select: { membership: { select: recipientSelect } },
      },
    },
  },
} satisfies Prisma.HearingSelect;

type LineRow = Prisma.HearingGetPayload<{ select: typeof lineSelect }>;
type Recipient = Prisma.MembershipGetPayload<{ select: typeof recipientSelect }>;

/**
 * How to reach someone (Settings → Notifications): the channels they chose that are switched on
 * and that they can receive (an email, a phone for SMS and WhatsApp). If none is left (say SMS
 * was switched off again), email, so nobody silently stops getting reminders.
 */
export function reachVia(m: Recipient, available: NotificationChannel[]): NotificationChannel[] {
  const stored = m.notificationPreference?.channels;
  const chosen = stored ? chosenChannels(stored) : DEFAULT_CHANNELS;
  const out = chosen.filter(
    (c) => available.includes(c) && (c === 'EMAIL' ? !!m.user.email : !!m.user.phone),
  );
  return out.length ? out : ['EMAIL'];
}

/** When they want reminders: the day before, the morning of, or both (the default). */
const timingOf = (m: Recipient) => m.notificationPreference?.timing ?? DEFAULT_TIMING;

/**
 * Hearing reminders and the daily digest (SPEC "Hearings and reminders"). Reminders also go by
 * SMS / WhatsApp to people who chose them, once Termii is on; the digest is email only.
 * Both are idempotent: every email has a dedupe key, so retries and overlapping runs send once.
 * Firms are found with the unscoped client; each firm's work then runs under that firm's scope.
 */
@Injectable()
export class RemindersService {
  private readonly logger = new Logger(RemindersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly sms: SmsService,
    private readonly whatsapp: WhatsAppService,
  ) {}

  /**
   * Every 10 minutes: hearings starting within the next 24 hours with no outcome get one reminder
   * per assigned person (decision 1: everyone assigned, Staff included). A rescheduled hearing has
   * a new start time, so it gets a fresh reminder.
   */
  async sendDueReminders(now = new Date()): Promise<number> {
    const due: Prisma.HearingWhereInput = {
      startsAt: { gt: now, lte: new Date(now.getTime() + DAY_MS) },
      outcomeRecordedAt: null,
      cancelledAt: null,
      case: { deletedAt: null },
    };
    const firmIds = await this.firmsWith(due);
    const available = availableChannels();
    let sent = 0;
    for (const firmId of firmIds) {
      await runAsFirm({ id: firmId }, async () => {
        const firm = await this.prisma.db.firm.findFirstOrThrow({
          select: { name: true, slug: true },
        });
        const hearings = await this.prisma.db.hearing.findMany({ where: due, select: lineSelect });
        for (const h of hearings) {
          const key = dateKey(h.date);
          const day = key === lagosDateKey(now) ? 'today' : 'tomorrow';
          for (const { membership: m } of h.case.assignments) {
            if (!timingOf(m).includes('DAY_BEFORE')) continue;
            const via = reachVia(m, available);
            const dedupe = `hearing-reminder:${h.id}:${h.startsAt.toISOString()}:${m.id}`;
            const hearing = line(h, firm.slug);
            if (via.includes('EMAIL') && m.user.email) {
              const ok = await this.email.send({
                to: m.user.email,
                firmId,
                dedupeKey: dedupe,
                email: hearingReminderTemplate({
                  name: m.user.fullName,
                  firmName: firm.name,
                  dayLabel: `${day}, ${formatDateKey(key)}`,
                  hearing,
                }),
              });
              if (ok) sent++;
            }
            sent += await this.sendPhone(m, via, firmId, dedupe, h, hearing, day, key);
          }
        }
      });
    }
    if (sent) this.logger.log(`hearing reminders: ${sent} sent`);
    return sent;
  }

  /**
   * 07:00 Lagos: today's hearings to each reachable member who has any. Admins get the whole
   * firm's, Lawyers and Staff only those on cases they're assigned to. Nobody gets an empty email.
   */
  async sendDailyDigest(now = new Date()): Promise<number> {
    const today = lagosDateKey(now);
    const where: Prisma.HearingWhereInput = {
      date: dateValue(today),
      cancelledAt: null,
      case: { deletedAt: null },
    };
    const firmIds = await this.firmsWith(where);
    const available = availableChannels();
    let sent = 0;
    for (const firmId of firmIds) {
      await runAsFirm({ id: firmId }, async () => {
        const firm = await this.prisma.db.firm.findFirstOrThrow({
          select: { name: true, slug: true },
        });
        const hearings = await this.prisma.db.hearing.findMany({
          where,
          orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
          select: lineSelect,
        });
        const members = await this.prisma.db.membership.findMany({
          where: reachable,
          select: recipientSelect,
        });
        for (const m of members) {
          if (!timingOf(m).includes('MORNING_OF')) continue;
          const via = reachVia(m, available);
          // By SMS / WhatsApp: one short message per hearing on their own cases still to happen.
          const assigned = hearings.filter(
            (h) => !h.outcomeRecordedAt && h.case.assignments.some((a) => a.membership.id === m.id),
          );
          for (const h of assigned)
            sent += await this.sendPhone(
              m,
              via,
              firmId,
              `hearing-morning:${h.id}:${h.startsAt.toISOString()}:${m.id}`,
              h,
              line(h, firm.slug),
              'today',
              today,
            );
          if (!via.includes('EMAIL')) continue;
          const mine =
            m.role === 'ADMIN'
              ? hearings
              : hearings.filter((h) => h.case.assignments.some((a) => a.membership.id === m.id));
          if (!mine.length || !m.user.email) continue;
          const ok = await this.email.send({
            to: m.user.email,
            firmId,
            dedupeKey: `hearing-digest:${today}:${m.id}`,
            email: dailyDigestTemplate({
              name: m.user.fullName,
              firmName: firm.name,
              dateLabel: formatDateKey(today),
              hearings: mine.map((h) => line(h, firm.slug)),
              link: firmUrl(firm.slug, '/hearings'),
            }),
          });
          if (ok) sent++;
        }
      });
    }
    if (sent) this.logger.log(`daily digest: ${sent} sent`);
    return sent;
  }

  /** A hearing reminder by each phone channel in `via` (SMS / WhatsApp), to the person's phone. */
  private async sendPhone(
    m: Recipient,
    via: NotificationChannel[],
    firmId: string,
    dedupe: string,
    h: LineRow,
    hearing: HearingLine,
    day: 'today' | 'tomorrow',
    key: string,
  ): Promise<number> {
    const phone = m.user.phone;
    if (!phone) return 0;
    let sent = 0;
    for (const channel of via) {
      if (channel === 'EMAIL') continue;
      const message = hearingReminderMessage({
        caseTitle: h.case.title,
        // "tomorrow at 9:00am, Tue 14 Jan 2027"
        when: h.time
          ? `${day} at ${hearing.time}, ${formatDateKey(key)}`
          : `${day}, ${formatDateKey(key)}`,
        purpose: hearing.purpose,
        link: hearing.link,
      });
      const service = channel === 'SMS' ? this.sms : this.whatsapp;
      const ok = await service.send({
        to: phone,
        firmId,
        dedupeKey: `${dedupe}:${channel}`,
        message,
      });
      if (ok) sent++;
    }
    return sent;
  }

  /** The firms with matching hearings. Unscoped on purpose: a system job across firms. */
  private async firmsWith(where: Prisma.HearingWhereInput): Promise<string[]> {
    const rows = await this.prisma.unscoped.hearing.findMany({
      where: { ...where, firm: liveFirm },
      distinct: ['firmId'],
      select: { firmId: true },
    });
    return rows.map((r) => r.firmId);
  }
}

function line(h: LineRow, slug: string): HearingLine {
  return {
    time: h.time ? formatTime(h.time) : 'Time not set',
    purpose:
      h.purpose === 'OTHER' && h.purposeDetail ? h.purposeDetail : HEARING_PURPOSE_LABEL[h.purpose],
    caseTitle: h.case.title,
    suitNumber: h.case.suitNumber,
    court: h.case.court?.name ?? null,
    link: firmUrl(slug, `/cases/${h.caseId}`),
  };
}
