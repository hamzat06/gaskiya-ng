import { Injectable } from '@nestjs/common';
import {
  CHANNEL_LABEL,
  type ClientUpdatesSettingsBody,
  DEFAULT_CHANNELS,
  DEFAULT_TIMING,
  NotificationPreferencesBody,
  type NotificationSettingsResponse,
  type ReminderTiming,
} from '@gaskiya/shared';
import type { z } from 'zod';
import { auditFirm } from '../audit/audit.js';
import { currentMember } from '../common/context/current-member.js';
import { Errors } from '../common/http/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { availableChannels, chosenChannels } from './channels.js';

type Prefs = z.output<typeof NotificationPreferencesBody>;

/** Settings → Notifications (SPEC "Notification settings"). */
@Injectable()
export class NotificationSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(): Promise<NotificationSettingsResponse> {
    const me = currentMember();
    const [m, firm] = await Promise.all([
      this.prisma.db.membership.findFirstOrThrow({
        where: { id: me.membershipId },
        select: {
          notificationsReviewedAt: true,
          notificationPreference: { select: { channels: true, timing: true } },
          user: { select: { phone: true } },
        },
      }),
      me.isAdmin
        ? this.prisma.db.firm.findFirstOrThrow({
            select: { clientUpdates: true, staffClientUpdates: true },
          })
        : null,
    ]);
    return {
      available: availableChannels(),
      channels: m.notificationPreference
        ? chosenChannels(m.notificationPreference.channels)
        : DEFAULT_CHANNELS,
      timing: (m.notificationPreference?.timing ?? DEFAULT_TIMING) as ReminderTiming[],
      phone: m.user.phone,
      reviewedAt: m.notificationsReviewedAt?.toISOString() ?? null,
      firm: firm
        ? { clientUpdates: firm.clientUpdates, staffCanSend: firm.staffClientUpdates }
        : null,
    };
  }

  /**
   * Saves the person's own choices. SMS and WhatsApp are refused while switched off (CLAUDE.md),
   * and need a phone number on the account. Saving also ticks the onboarding step.
   */
  async save(body: Prefs): Promise<NotificationSettingsResponse> {
    const me = currentMember();
    const available = availableChannels();
    const off = body.channels.filter((c) => !available.includes(c));
    if (off.length)
      throw Errors.validation({
        channels: [`${off.map((c) => CHANNEL_LABEL[c]).join(' and ')} isn’t available yet.`],
      });
    if (body.channels.some((c) => c !== 'EMAIL')) {
      const user = await this.prisma.db.membership.findFirstOrThrow({
        where: { id: me.membershipId },
        select: { user: { select: { phone: true } } },
      });
      if (!user.user.phone)
        throw Errors.validation({
          channels: ['Add a phone number to your account first.'],
        });
    }
    await this.prisma.db.$transaction(async (tx) => {
      await tx.notificationPreference.upsert({
        where: { membershipId: me.membershipId },
        create: {
          membershipId: me.membershipId,
          firmId: me.firmId,
          channels: body.channels,
          timing: body.timing,
        },
        update: { channels: body.channels, timing: body.timing },
      });
      await tx.membership.update({
        where: { id: me.membershipId },
        data: { notificationsReviewedAt: new Date() },
      });
    });
    return this.get();
  }

  /** Admins: "Send updates to clients" and "Staff assigned to the case can send updates". */
  async saveFirm(body: ClientUpdatesSettingsBody): Promise<NotificationSettingsResponse> {
    const staffCanSend = body.clientUpdates && body.staffCanSend;
    await this.prisma.db.$transaction(async (tx) => {
      const before = await tx.firm.findFirstOrThrow({
        select: { id: true, clientUpdates: true, staffClientUpdates: true },
      });
      await tx.firm.update({
        where: { id: before.id },
        data: { clientUpdates: body.clientUpdates, staffClientUpdates: staffCanSend },
      });
      if (before.clientUpdates !== body.clientUpdates)
        await auditFirm(tx, {
          action: body.clientUpdates ? 'firm.client_updates_on' : 'firm.client_updates_off',
          entity: 'firm',
          entityId: before.id,
        });
      if (before.staffClientUpdates !== staffCanSend)
        await auditFirm(tx, {
          action: staffCanSend ? 'firm.staff_client_updates_on' : 'firm.staff_client_updates_off',
          entity: 'firm',
          entityId: before.id,
        });
    });
    return this.get();
  }
}
