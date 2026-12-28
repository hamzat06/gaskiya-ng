import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import {
  type ClientUpdateBlock,
  type ClientUpdateStatus,
  CLIENT_UPDATE_BLOCK_TEXT,
  formatDateKey,
  formatTime,
  HEARING_PURPOSE_LABEL,
  lagosDateKey,
  type NotificationChannel,
  type TellClientResponse,
} from '@gaskiya/shared';
import type { Queue } from 'bullmq';
import { auditFirm } from '../audit/audit.js';
import { visibleCases } from '../cases/case-access.js';
import { type CurrentMember, currentMember } from '../common/context/current-member.js';
import { runAsFirm } from '../common/context/request-context.js';
import { AppError, Errors } from '../common/http/app-error.js';
import { QUEUES } from '../jobs/queues.js';
import { availableChannels } from '../notifications/channels.js';
import { EmailService } from '../notifications/email.service.js';
import { clientUpdateTemplate } from '../notifications/email.templates.js';
import { clientUpdateMessage, clientUpdateText } from '../notifications/phone-messages.js';
import { SmsService } from '../notifications/sms.service.js';
import { WhatsAppService } from '../notifications/whatsapp.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { dateKey } from './hearing-view.js';

export const CLIENT_UPDATE_JOB = 'client-update';

const clientSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  updatesAgreed: true,
  deletedAt: true,
} as const;

type ClientRow = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  updatesAgreed: boolean;
};

/** How a client can be reached: email if on file, SMS / WhatsApp once on and a phone is on file. */
function clientChannels(c: ClientRow, available: NotificationChannel[]): NotificationChannel[] {
  return available.filter((ch) => (ch === 'EMAIL' ? !!c.email : !!c.phone));
}

/**
 * "Tell the client" about a hearing (decided 28 Dec 2026). A fixed message, never note text or
 * adjournment reasons. Needs, all enforced here:
 * - the firm's "Send updates to clients" switch on;
 * - an Admin, or a Lawyer on the case, or Staff on the case when the Admin allows it;
 * - the client marked "Agreed to receive updates", with an email (or a phone once SMS is on).
 * Sent through the job queue; each hearing date is sent once.
 */
@Injectable()
export class ClientUpdatesService {
  private readonly logger = new Logger(ClientUpdatesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly sms: SmsService,
    private readonly whatsapp: WhatsAppService,
    @InjectQueue(QUEUES.reminders) private readonly queue: Queue,
  ) {}

  /** For the "Tell the client" tick on a case's hearing forms. */
  async status(caseId: string): Promise<ClientUpdateStatus> {
    const me = currentMember();
    const c = await this.prisma.db.case.findFirst({
      where: { id: caseId, ...visibleCases(me) },
      select: { client: { select: clientSelect } },
    });
    if (!c) throw Errors.notFound();
    const { blocked, channels } = await this.check(me, c.client);
    return { blocked, client: { id: c.client.id, name: c.client.name }, channels };
  }

  async tell(hearingId: string): Promise<TellClientResponse> {
    const me = currentMember();
    const h = await this.prisma.db.hearing.findFirst({
      where: { id: hearingId, case: visibleCases(me) },
      select: {
        id: true,
        caseId: true,
        date: true,
        startsAt: true,
        cancelledAt: true,
        outcomeRecordedAt: true,
        case: { select: { client: { select: clientSelect } } },
      },
    });
    if (!h) throw Errors.notFound();
    if (h.cancelledAt || h.outcomeRecordedAt || dateKey(h.date) < lagosDateKey())
      throw Errors.conflict('Only an upcoming hearing can be sent to the client.');
    const { blocked, channels } = await this.check(me, h.case.client);
    if (blocked === 'OFF')
      throw new AppError('FORBIDDEN', 403, 'Client updates are switched off for this firm.');
    if (blocked === 'NOT_ALLOWED')
      throw new AppError('FORBIDDEN', 403, 'An Admin or the case’s lawyer can send this update.');
    if (blocked) throw Errors.conflict(`${CLIENT_UPDATE_BLOCK_TEXT[blocked]}.`);

    const toldAt = new Date();
    await this.prisma.db.$transaction(async (tx) => {
      const { count } = await tx.hearing.updateMany({
        where: { id: h.id, clientToldAt: null, startsAt: h.startsAt },
        data: { clientToldAt: toldAt, clientToldById: me.userId, clientToldByName: me.userName },
      });
      if (!count) throw Errors.conflict('The client has already been told about this hearing.');
      await auditFirm(tx, {
        action: 'hearing.client_told',
        entity: 'hearing',
        entityId: h.id,
        changes: { caseId: h.caseId, channels },
      });
    });
    const startsAt = h.startsAt.toISOString();
    await this.queue.add(
      CLIENT_UPDATE_JOB,
      { firmId: me.firmId, hearingId: h.id, startsAt },
      { jobId: `client-update-${h.id}-${h.startsAt.getTime()}` },
    );
    return { channels, toldAt: toldAt.toISOString() };
  }

  /**
   * The job: sends the update. Idempotent (a dedupe key per hearing date and channel). Checks
   * again, so a hearing moved or cancelled, or a client who withdrew, since the tick gets nothing.
   */
  async deliver(firmId: string, hearingId: string, startsAt: string): Promise<number> {
    return runAsFirm({ id: firmId }, async () => {
      const h = await this.prisma.db.hearing.findFirst({
        where: { id: hearingId },
        select: {
          id: true,
          date: true,
          time: true,
          startsAt: true,
          purpose: true,
          purposeDetail: true,
          cancelledAt: true,
          clientToldAt: true,
          case: {
            select: {
              title: true,
              deletedAt: true,
              court: { select: { name: true } },
              client: { select: clientSelect },
            },
          },
        },
      });
      const firm = await this.prisma.db.firm.findFirstOrThrow({
        select: { name: true, email: true, clientUpdates: true },
      });
      const client = h?.case.client;
      if (
        !h ||
        !client ||
        h.startsAt.toISOString() !== startsAt ||
        h.cancelledAt ||
        !h.clientToldAt ||
        h.case.deletedAt ||
        client.deletedAt ||
        !client.updatesAgreed ||
        !firm.clientUpdates
      ) {
        this.logger.log(`client update ${hearingId}: no longer due, skipped`);
        return 0;
      }
      const key = dateKey(h.date);
      const words = {
        firmName: firm.name,
        caseTitle: h.case.title,
        court: h.case.court?.name ?? null,
        when: h.time ? `${formatDateKey(key)} at ${formatTime(h.time)}` : formatDateKey(key),
        purpose:
          h.purpose === 'OTHER' && h.purposeDetail
            ? h.purposeDetail
            : HEARING_PURPOSE_LABEL[h.purpose].toLowerCase(),
      };
      const dedupe = `client-update:${h.id}:${startsAt}`;
      let sent = 0;
      for (const channel of clientChannels(client, availableChannels())) {
        if (channel === 'EMAIL') {
          const ok = await this.email.send({
            to: client.email!,
            firmId,
            dedupeKey: dedupe,
            email: clientUpdateTemplate({
              firmName: firm.name,
              firmEmail: firm.email,
              text: clientUpdateText(words),
            }),
          });
          if (ok) sent++;
          continue;
        }
        const service = channel === 'SMS' ? this.sms : this.whatsapp;
        const ok = await service.send({
          to: client.phone!,
          firmId,
          dedupeKey: `${dedupe}:${channel}`,
          message: clientUpdateMessage(words),
        });
        if (ok) sent++;
      }
      return sent;
    });
  }

  /** Why this person can't tell this client, or null; and how the client would be reached. */
  private async check(
    me: CurrentMember,
    client: ClientRow & { deletedAt: Date | null },
  ): Promise<{ blocked: ClientUpdateBlock | null; channels: NotificationChannel[] }> {
    const firm = await this.prisma.db.firm.findFirstOrThrow({
      select: { clientUpdates: true, staffClientUpdates: true },
    });
    const channels = clientChannels(client, availableChannels());
    // Lawyers and Staff only see cases they're assigned to, so seeing the case means assigned.
    const roleOk = me.role !== 'STAFF' || firm.staffClientUpdates;
    const blocked: ClientUpdateBlock | null = !firm.clientUpdates
      ? 'OFF'
      : !roleOk
        ? 'NOT_ALLOWED'
        : !client.updatesAgreed
          ? 'NO_CONSENT'
          : !channels.length
            ? 'NO_CONTACT'
            : null;
    return { blocked, channels };
  }
}
